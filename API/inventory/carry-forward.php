<?php
declare(strict_types=1);

/** Reconcile later monthly openings to the item's calculated prior-month ending. */
function carry_forward_lot_balances(PDO $connection, int $lotId, int $year, int $month, float $balanceDelta): void
{
    $itemQuery = $connection->prepare('SELECT item_id FROM item_lots WHERE lot_id = :lot_id');
    $itemQuery->execute(['lot_id' => $lotId]);
    $itemId = $itemQuery->fetchColumn();
    if ($itemId === false) return;

    $lotsQuery = $connection->prepare(
        'SELECT l.lot_id, l.is_active, r.retired_year, r.retired_month
         FROM item_lots l
         LEFT JOIN item_lot_retirements r ON r.lot_id = l.lot_id
         WHERE l.item_id = :item_id'
    );
    $lotsQuery->execute(['item_id' => (int) $itemId]);
    $lots = [];
    foreach ($lotsQuery->fetchAll(PDO::FETCH_ASSOC) as $lot) $lots[(int) $lot['lot_id']] = $lot;

    $snapshotsQuery = $connection->prepare(
        'SELECT b.lot_id, b.year, b.month, b.beginning_balance
         FROM monthly_balances b
         JOIN item_lots l ON l.lot_id = b.lot_id
         WHERE l.item_id = :item_id
           AND (b.year > :year OR (b.year = :same_year AND b.month >= :month))
         ORDER BY b.year, b.month, b.beginning_balance DESC, b.lot_id'
    );
    $snapshotsQuery->execute([
        'item_id' => (int) $itemId, 'year' => $year, 'same_year' => $year, 'month' => $month,
    ]);
    $snapshots = [];
    $lastPeriod = null;
    foreach ($snapshotsQuery->fetchAll(PDO::FETCH_ASSOC) as $snapshot) {
        $period = sprintf('%04d-%02d', (int) $snapshot['year'], (int) $snapshot['month']);
        $snapshots[$period][] = $snapshot;
        $lastPeriod = $period;
    }
    if ($lastPeriod === null) return;

    $firstPeriod = sprintf('%04d-%02d', $year, $month);
    $sourceRows = array_filter($snapshots[$firstPeriod] ?? [], static function (array $row) use ($lots, $year, $month): bool {
        $lot = $lots[(int) $row['lot_id']] ?? null;
        if ($lot === null) return false;
        if ((int) $lot['is_active'] === 1) return true;
        return $lot['retired_year'] !== null
            && ((int) $lot['retired_year'] > $year
                || ((int) $lot['retired_year'] === $year && (int) $lot['retired_month'] > $month));
    });

    // Start reconciliation from the item's actual ending immediately before
    // the edited period. This repairs a selected month whose saved opening is
    // zero even though earlier months already carry stock forward.
    $priorItemEnding = null;
    $firstPriorPeriodQuery = $connection->prepare(
        'SELECT MIN(b.year * 100 + b.month)
         FROM monthly_balances b
         JOIN item_lots l ON l.lot_id = b.lot_id
         WHERE l.item_id = :item_id
           AND (b.year < :year OR (b.year = :same_year AND b.month < :month))'
    );
    $firstPriorPeriodQuery->execute([
        'item_id' => (int) $itemId, 'year' => $year, 'same_year' => $year, 'month' => $month,
    ]);
    $firstPriorPeriodNumber = (int) $firstPriorPeriodQuery->fetchColumn();
    if ($firstPriorPeriodNumber > 0) {
        $firstPriorYear = intdiv($firstPriorPeriodNumber, 100);
        $firstPriorMonth = $firstPriorPeriodNumber % 100;
        $firstPriorStart = sprintf('%04d-%02d-01', $firstPriorYear, $firstPriorMonth);
        $openingQuery = $connection->prepare(
            'SELECT COALESCE(SUM(b.beginning_balance), 0)
             FROM monthly_balances b
             JOIN item_lots l ON l.lot_id = b.lot_id
             WHERE l.item_id = :item_id AND b.year = :year AND b.month = :month'
        );
        $openingQuery->execute([
            'item_id' => (int) $itemId, 'year' => $firstPriorYear, 'month' => $firstPriorMonth,
        ]);
        $priorItemEnding = (float) $openingQuery->fetchColumn();
        $movementDeltaQuery = $connection->prepare(
            'SELECT COALESCE(SUM(CASE
                 WHEN m.movement_type IN (\'in\', \'adjustment_in\') THEN m.quantity
                 WHEN m.movement_type IN (\'out\', \'adjustment_out\') THEN -m.quantity
                 ELSE 0 END), 0)
             FROM stock_movements m
             JOIN item_lots l ON l.lot_id = m.lot_id
             WHERE l.item_id = :item_id AND m.movement_date >= :start_date
               AND m.movement_date < :end_date AND m.voided_at IS NULL'
        );
        $movementDeltaQuery->execute([
            'item_id' => (int) $itemId, 'start_date' => $firstPriorStart,
            'end_date' => $firstPeriod . '-01',
        ]);
        $priorItemEnding += (float) $movementDeltaQuery->fetchColumn();
    }

    $visibleStartRows = array_filter($snapshots[$firstPeriod] ?? [], static function (array $row) use ($lots, $year, $month): bool {
        $lot = $lots[(int) $row['lot_id']] ?? null;
        if ($lot === null) return false;
        if ((int) $lot['is_active'] === 1) return true;
        return $lot['retired_year'] !== null
            && ((int) $lot['retired_year'] > $year
                || ((int) $lot['retired_year'] === $year && (int) $lot['retired_month'] > $month));
    });

    // A movement may be recorded before this month has its own saved snapshot.
    // In that case, retain the established delta propagation behavior.
    if ($sourceRows === [] && $visibleStartRows === []) {
        if (abs($balanceDelta) < 0.0000001) return;
        $lineageLotId = $lotId;
        $updateByLot = $connection->prepare(
            'UPDATE monthly_balances SET beginning_balance = beginning_balance + :delta
             WHERE lot_id = :lot_id AND year = :year AND month = :month'
        );
        $cursor = new DateTimeImmutable($firstPeriod . '-01');
        $last = new DateTimeImmutable($lastPeriod . '-01');
        while ($cursor <= $last) {
            $period = $cursor->format('Y-m');
            $periodYear = (int) $cursor->format('Y');
            $periodMonth = (int) $cursor->format('n');
            $periodRows = $snapshots[$period] ?? [];
            $byLot = [];
            foreach ($periodRows as $row) $byLot[(int) $row['lot_id']] = $row;
            $lineage = $lots[$lineageLotId] ?? null;
            $visible = $lineage !== null && ((int) $lineage['is_active'] === 1
                || ($lineage['retired_year'] !== null
                    && ((int) $lineage['retired_year'] > $periodYear
                        || ((int) $lineage['retired_year'] === $periodYear
                            && (int) $lineage['retired_month'] > $periodMonth))));
            if ($visible && isset($byLot[$lineageLotId])) {
                $updateByLot->execute([
                    'delta' => $balanceDelta, 'lot_id' => $lineageLotId,
                    'year' => $periodYear, 'month' => $periodMonth,
                ]);
            } elseif (!$visible) {
                foreach ($periodRows as $candidate) {
                    $candidateId = (int) $candidate['lot_id'];
                    $candidateLot = $lots[$candidateId] ?? null;
                    if ($candidateLot === null) continue;
                    $candidateVisible = (int) $candidateLot['is_active'] === 1
                        || ($candidateLot['retired_year'] !== null
                            && ((int) $candidateLot['retired_year'] > $periodYear
                                || ((int) $candidateLot['retired_year'] === $periodYear
                                    && (int) $candidateLot['retired_month'] > $periodMonth)));
                    if (!$candidateVisible) continue;
                    $lineageLotId = $candidateId;
                    $updateByLot->execute([
                        'delta' => $balanceDelta, 'lot_id' => $lineageLotId,
                        'year' => $periodYear, 'month' => $periodMonth,
                    ]);
                    break;
                }
            }
            $cursor = $cursor->modify('+1 month');
        }
        return;
    }

    $lastEnd = (new DateTimeImmutable($lastPeriod . '-01'))->modify('+1 month')->format('Y-m-d');
    $movementQuery = $connection->prepare(
        'SELECT lot_id, movement_type, quantity, SUBSTRING(movement_date, 1, 7) AS period
         FROM stock_movements
         WHERE lot_id IN (SELECT lot_id FROM item_lots WHERE item_id = :item_id)
           AND movement_date >= :start_date AND movement_date < :end_date AND voided_at IS NULL
         ORDER BY movement_date, movement_id'
    );
    $movementQuery->execute([
        'item_id' => (int) $itemId, 'start_date' => $firstPeriod . '-01', 'end_date' => $lastEnd,
    ]);
    $movements = [];
    foreach ($movementQuery->fetchAll(PDO::FETCH_ASSOC) as $movement) {
        $movements[$movement['period']][(int) $movement['lot_id']][] = $movement;
    }

    $setOpening = $connection->prepare(
        'UPDATE monthly_balances SET beginning_balance = :opening
         WHERE lot_id = :lot_id AND year = :year AND month = :month'
    );
    $cursor = new DateTimeImmutable($firstPeriod . '-01');
    $last = new DateTimeImmutable($lastPeriod . '-01');
    $priorEnding = $priorItemEnding;
    $lineageLotId = $lotId;

    while ($cursor <= $last) {
        $period = $cursor->format('Y-m');
        $periodYear = (int) $cursor->format('Y');
        $periodMonth = (int) $cursor->format('n');
        $visibleIds = [];
        foreach ($lots as $candidateId => $lot) {
            if ((int) $lot['is_active'] === 1
                || ($lot['retired_year'] !== null
                    && ((int) $lot['retired_year'] > $periodYear
                        || ((int) $lot['retired_year'] === $periodYear
                            && (int) $lot['retired_month'] > $periodMonth)))) {
                $visibleIds[] = (int) $candidateId;
            }
        }

        $visibleRows = array_values(array_filter(
            $snapshots[$period] ?? [],
            static fn (array $row): bool => in_array((int) $row['lot_id'], $visibleIds, true)
        ));
        // Months without a saved lot snapshot still carry the previous
        // month's balance forward. Treating their opening as zero loses stock
        // the next time a snapshot appears (especially across year changes).
        $openingTotal = $visibleRows === []
            ? (float) ($priorEnding ?? 0.0)
            : array_sum(array_map(static fn (array $row): float => (float) $row['beginning_balance'], $visibleRows));

        $hasNegativeOpening = count(array_filter(
            $visibleRows,
            static fn (array $row): bool => (float) $row['beginning_balance'] < -0.0005
        )) > 0;
        if ($visibleRows !== [] && ($priorEnding !== null || $hasNegativeOpening)) {
            $targetId = null;
            foreach ($visibleRows as $row) {
                if ((int) $row['lot_id'] === $lineageLotId) {
                    $targetId = $lineageLotId;
                    break;
                }
            }
            if ($targetId === null) $targetId = (int) $visibleRows[0]['lot_id'];

            // Preserve the item's opening total without carrying negative
            // stock on an individual lot. Old lot consolidation snapshots
            // could leave one lot negative while another kept the same stock.
            $desiredOpening = max(0.0, $priorEnding ?? $openingTotal);
            $openingByLot = [];
            foreach ($visibleRows as $row) {
                $openingByLot[(int) $row['lot_id']] = max(0.0, (float) $row['beginning_balance']);
            }
            $normalizedTotal = array_sum($openingByLot);
            if ($desiredOpening >= $normalizedTotal) {
                $openingByLot[$targetId] += $desiredOpening - $normalizedTotal;
            } else {
                $reductionOrder = array_keys($openingByLot);
                usort($reductionOrder, static function (int $left, int $right) use ($openingByLot, $targetId): int {
                    if ($left === $targetId) return -1;
                    if ($right === $targetId) return 1;
                    return $openingByLot[$right] <=> $openingByLot[$left];
                });
                $remainingReduction = $normalizedTotal - $desiredOpening;
                foreach ($reductionOrder as $reductionLotId) {
                    $reduction = min($openingByLot[$reductionLotId], $remainingReduction);
                    $openingByLot[$reductionLotId] -= $reduction;
                    $remainingReduction -= $reduction;
                    if ($remainingReduction <= 0.0005) break;
                }
            }

            foreach ($visibleRows as $visibleRow) {
                $visibleLotId = (int) $visibleRow['lot_id'];
                $correctedOpening = $openingByLot[$visibleLotId] ?? 0.0;
                if (abs($correctedOpening - (float) $visibleRow['beginning_balance']) <= 0.0005) continue;
                $setOpening->execute([
                    'opening' => $correctedOpening, 'lot_id' => $visibleLotId,
                    'year' => $periodYear, 'month' => $periodMonth,
                ]);
                foreach ($snapshots[$period] as &$row) {
                    if ((int) $row['lot_id'] === $visibleLotId) $row['beginning_balance'] = $correctedOpening;
                }
                unset($row);
            }
            $openingTotal = $desiredOpening;
            $lineageLotId = $targetId;
        }

        $periodMovementDelta = 0.0;
        foreach ($visibleIds as $visibleId) {
            foreach ($movements[$period][$visibleId] ?? [] as $movement) {
                $isIn = in_array($movement['movement_type'], ['in', 'adjustment_in'], true);
                $periodMovementDelta += ($isIn ? 1 : -1) * (float) $movement['quantity'];
            }
        }
        $priorEnding = $openingTotal + $periodMovementDelta;
        $cursor = $cursor->modify('+1 month');
    }
}
