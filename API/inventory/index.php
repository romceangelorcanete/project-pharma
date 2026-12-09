<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

api_require_method('GET');
$user = api_require_roles(['admin', 'pharmacist']);

$sectionKey = strtolower(trim((string) ($_GET['section'] ?? '')));
$sectionNames = [
    'regular' => 'Regular',
    'donation' => 'Donation',
    'mhmap' => 'MHMAP',
];
if (!isset($sectionNames[$sectionKey])) {
    api_json(400, ['error' => 'Section must be regular, donation, or mhmap.']);
}

$period = trim((string) ($_GET['month'] ?? ''));
if (!preg_match('/^(\d{4})-(0[1-9]|1[0-2])$/', $period, $matches)) {
    api_json(400, ['error' => 'Month must use YYYY-MM format.']);
}

$year = (int) $matches[1];
$month = (int) $matches[2];
$firstDay = sprintf('%04d-%02d-01', $year, $month);
$nextMonth = (new DateTimeImmutable($firstDay))->modify('+1 month')->format('Y-m-d');

try {
    $connection = api_db();
    $connection->exec(
        'CREATE TABLE IF NOT EXISTS monthly_delivery_snapshots (
            item_id INT UNSIGNED NOT NULL,
            year SMALLINT UNSIGNED NOT NULL,
            month TINYINT UNSIGNED NOT NULL,
            rows_json JSON NOT NULL,
            updated_by INT UNSIGNED NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (item_id, year, month),
            CONSTRAINT fk_monthly_delivery_item FOREIGN KEY (item_id) REFERENCES items (item_id) ON DELETE CASCADE,
            CONSTRAINT fk_monthly_delivery_user FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL
        ) ENGINE=InnoDB'
    );
    $connection->exec(
        'CREATE TABLE IF NOT EXISTS item_lot_retirements (
            lot_id INT UNSIGNED NOT NULL,
            retired_year SMALLINT UNSIGNED NOT NULL,
            retired_month TINYINT UNSIGNED NOT NULL,
            retired_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (lot_id),
            CONSTRAINT fk_lot_retirement_lot FOREIGN KEY (lot_id) REFERENCES item_lots (lot_id) ON DELETE CASCADE
        ) ENGINE=InnoDB'
    );
    $connection->exec(
        'CREATE TABLE IF NOT EXISTS monthly_consumption_snapshots (
            item_id INT UNSIGNED NOT NULL,
            year SMALLINT UNSIGNED NOT NULL,
            month TINYINT UNSIGNED NOT NULL,
            quantity DECIMAL(14,3) NOT NULL DEFAULT 0,
            dpri_price DECIMAL(12,2) NOT NULL DEFAULT 0,
            source_name VARCHAR(255) NOT NULL,
            updated_by INT UNSIGNED NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (item_id, year, month),
            CONSTRAINT fk_monthly_consumption_item FOREIGN KEY (item_id) REFERENCES items (item_id) ON DELETE CASCADE,
            CONSTRAINT fk_monthly_consumption_user FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL
        ) ENGINE=InnoDB'
    );
    $consumptionColumns = $connection->query("SHOW COLUMNS FROM monthly_consumption_snapshots LIKE 'dpri_price'");
    if ($consumptionColumns->fetchColumn() === false) {
        $connection->exec('ALTER TABLE monthly_consumption_snapshots ADD COLUMN dpri_price DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER quantity');
    }
    $itemsQuery = $connection->prepare(
        'SELECT i.item_id, i.stock_no, i.item_name, i.created_at, i.unit_of_measure,
                i.unit_price, i.dpri_price, i.other_category,
                c.name AS category_name, l.lot_id, l.lot_number, l.expiry_date,
                (SELECT CONCAT(origin.year, \'-\', LPAD(origin.month, 2, \'0\'))
                 FROM monthly_balances origin
                 WHERE origin.lot_id = l.lot_id
                 ORDER BY origin.year, origin.month LIMIT 1) AS lot_start_period,
                COALESCE(b.beginning_balance, 0) AS beginning_balance,
                CASE WHEN b.lot_id IS NULL THEN NULL
                     ELSE CONCAT(b.year, \'-\', LPAD(b.month, 2, \'0\'), \'-01\')
                END AS snapshot_start
         FROM stock_types s
         JOIN items i ON i.stock_type_id = s.stock_type_id AND i.is_active = 1
         LEFT JOIN categories c ON c.category_id = i.category_id
         LEFT JOIN item_lots l ON l.item_id = i.item_id
         LEFT JOIN item_lot_retirements lr ON lr.lot_id = l.lot_id
         LEFT JOIN monthly_balances b
           ON b.lot_id = l.lot_id
          AND b.year * 100 + b.month = (
              SELECT MAX(snapshot.year * 100 + snapshot.month)
              FROM monthly_balances snapshot
              WHERE snapshot.lot_id = l.lot_id
                AND (snapshot.year < :snapshot_year OR
                     (snapshot.year = :snapshot_same_year AND snapshot.month <= :snapshot_month))
          )
         WHERE s.name = :section
           AND (
               l.lot_id IS NULL
               OR (
                   l.is_active = 1
                   AND (
                       b.lot_id IS NOT NULL
                       OR (
                           l.created_at < :lot_created_before
                           AND NOT EXISTS (
                               SELECT 1 FROM monthly_balances future_lot_balance
                               WHERE future_lot_balance.lot_id = l.lot_id
                                 AND (future_lot_balance.year > :future_year
                                      OR (future_lot_balance.year = :future_same_year
                                          AND future_lot_balance.month > :future_month))
                           )
                       )
                   )
               )
               OR (
                   l.is_active = 0 AND lr.lot_id IS NOT NULL AND b.lot_id IS NOT NULL
                   AND (lr.retired_year > :retired_year OR (lr.retired_year = :retired_same_year AND lr.retired_month > :retired_month))
               )
               OR (
                   l.is_active = 0 AND lr.lot_id IS NULL AND b.lot_id IS NOT NULL
                   AND EXISTS (
                       SELECT 1 FROM monthly_balances latest_legacy_balance
                       WHERE latest_legacy_balance.lot_id = l.lot_id
                         AND CONCAT(latest_legacy_balance.year, \'-\', LPAD(latest_legacy_balance.month, 2, \'0\')) >= :legacy_period
                   )
                   AND EXISTS (
                       SELECT 1 FROM item_lots later_active_lot
                       JOIN monthly_balances later_active_balance ON later_active_balance.lot_id = later_active_lot.lot_id
                       WHERE later_active_lot.item_id = l.item_id AND later_active_lot.is_active = 1
                         AND CONCAT(later_active_balance.year, \'-\', LPAD(later_active_balance.month, 2, \'0\')) > :legacy_active_period
                   )
               )
           )
         ORDER BY i.item_name, l.expiry_date, l.lot_number'
    );
    $itemsQuery->execute([
        'snapshot_year' => $year,
        'snapshot_same_year' => $year,
        'snapshot_month' => $month,
        'lot_created_before' => $nextMonth,
        'future_year' => $year,
        'future_same_year' => $year,
        'future_month' => $month,
        'retired_year' => $year,
        'retired_same_year' => $year,
        'retired_month' => $month,
        'legacy_period' => $period,
        'legacy_active_period' => $period,
        'section' => $sectionNames[$sectionKey],
    ]);
    $items = $itemsQuery->fetchAll();

    // Historical delivery rows can belong to lots retired from the selected
    // month. Keep their item association so they remain visible in later
    // months' delivery history.
    $allLotItemRows = [];
    if (in_array($sectionKey, ['regular', 'donation', 'mhmap'], true)) {
        $allLotItemQuery = $connection->prepare(
            'SELECT l.lot_id, l.item_id
             FROM item_lots l
             JOIN items i ON i.item_id = l.item_id AND i.is_active = 1
             JOIN stock_types s ON s.stock_type_id = i.stock_type_id
             WHERE s.name = :section'
        );
        $allLotItemQuery->execute(['section' => $sectionNames[$sectionKey]]);
        $allLotItemRows = $allLotItemQuery->fetchAll(PDO::FETCH_ASSOC);
    }

    $historyQuery = $connection->prepare(
        'SELECT m.movement_id, m.lot_id, m.movement_type, m.movement_date, m.quantity,
                m.counterparty, m.reference, m.remarks, m.days_to_consume
         FROM stock_movements m
         JOIN item_lots l ON l.lot_id = m.lot_id
         JOIN items i ON i.item_id = l.item_id
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE s.name = :section
           AND m.movement_date < :first_day
           AND m.voided_at IS NULL
         ORDER BY m.movement_date, m.movement_id'
    );
    $historyQuery->execute([
        'section' => $sectionNames[$sectionKey],
        'first_day' => $firstDay,
    ]);
    $historyRows = $historyQuery->fetchAll();

    $movementQuery = $connection->prepare(
        'SELECT m.movement_id, m.lot_id, m.movement_type, m.movement_date,
                m.quantity, m.counterparty, m.reference, m.remarks,
                m.days_to_consume
         FROM stock_movements m
         JOIN item_lots l ON l.lot_id = m.lot_id
         JOIN items i ON i.item_id = l.item_id
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE s.name = :section
           AND m.movement_date >= :first_day
           AND m.movement_date < :next_month
           AND m.voided_at IS NULL
         ORDER BY m.movement_date, m.movement_id'
    );
    $movementQuery->execute([
        'section' => $sectionNames[$sectionKey],
        'first_day' => $firstDay,
        'next_month' => $nextMonth,
    ]);
    $movementRows = $movementQuery->fetchAll();
} catch (PDOException $error) {
    error_log('Inventory read failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not load inventory.']);
}

$historyByLot = [];
$historyByLotPeriod = [];
foreach ($historyRows as $movement) {
    $lotId = (int) $movement['lot_id'];
    $historyByLot[$lotId][] = $movement;
    $historyByLotPeriod[$lotId][substr($movement['movement_date'], 0, 7)][] = $movement;
}

$movementsByLot = [];
foreach ($movementRows as $movement) {
    $lotId = (int) $movement['lot_id'];
    $movementsByLot[$lotId][] = $movement;
}

// Show the previous month's delivery rows alongside this month's receipts.
// Carryover rows are display-only; stock balances and Stock Card movements
// stay scoped to their actual movement dates below.
$itemIdByLot = [];
if (in_array($sectionKey, ['regular', 'donation', 'mhmap'], true)) {
    foreach ($allLotItemRows as $lotItem) {
        $itemIdByLot[(int) $lotItem['lot_id']] = (int) $lotItem['item_id'];
    }
} else {
    foreach ($items as $item) {
        if ($item['lot_id'] !== null) $itemIdByLot[(int) $item['lot_id']] = (int) $item['item_id'];
    }
}
$firstItemSnapshotQuery = $connection->prepare(
    'SELECT l.item_id, MIN(b.year * 100 + b.month) AS first_period
     FROM item_lots l
     JOIN items i ON i.item_id = l.item_id AND i.is_active = 1
     JOIN stock_types s ON s.stock_type_id = i.stock_type_id
     JOIN monthly_balances b ON b.lot_id = l.lot_id
     WHERE s.name = :section
     GROUP BY l.item_id'
);
$firstItemSnapshotQuery->execute(['section' => $sectionNames[$sectionKey]]);
$firstItemPeriodByItem = [];
$firstItemBeginningByItem = [];
$itemSnapshotBeginningQuery = $connection->prepare(
    'SELECT COALESCE(SUM(b.beginning_balance), 0)
     FROM item_lots l
     JOIN monthly_balances b ON b.lot_id = l.lot_id
     WHERE l.item_id = :item_id AND b.year = :year AND b.month = :month'
);
foreach ($firstItemSnapshotQuery->fetchAll(PDO::FETCH_ASSOC) as $firstSnapshot) {
    $itemId = (int) $firstSnapshot['item_id'];
    $firstPeriodNumber = (int) $firstSnapshot['first_period'];
    $firstYear = intdiv($firstPeriodNumber, 100);
    $firstMonth = $firstPeriodNumber % 100;
    $firstPeriod = sprintf('%04d-%02d', $firstYear, $firstMonth);
    $firstItemPeriodByItem[$itemId] = $firstPeriod;
    $itemSnapshotBeginningQuery->execute([
        'item_id' => $itemId,
        'year' => $firstYear,
        'month' => $firstMonth,
    ]);
    $firstItemBeginningByItem[$itemId] = (float) $itemSnapshotBeginningQuery->fetchColumn();
}

// Rebuild each item's prior ending from its first saved opening plus actual
// movements. Later monthly openings can be stale after lot consolidation.
$priorItemEndingByItem = [];
$hasPriorItemEndingByItem = [];
if (in_array($sectionKey, ['regular', 'donation', 'mhmap'], true)) {
    foreach ($firstItemBeginningByItem as $itemId => $firstBeginning) {
        $firstPeriod = $firstItemPeriodByItem[$itemId];
        if ($firstPeriod >= $period) continue;
        $balance = $firstBeginning;
        $firstPeriodStart = $firstPeriod . '-01';
        foreach ($historyRows as $movement) {
            if (($itemIdByLot[(int) $movement['lot_id']] ?? null) !== (int) $itemId
                || $movement['movement_date'] < $firstPeriodStart) continue;
            $balance += in_array($movement['movement_type'], ['in', 'adjustment_in'], true)
                ? (float) $movement['quantity'] : -(float) $movement['quantity'];
        }
        $priorItemEndingByItem[(int) $itemId] = $balance;
        $hasPriorItemEndingByItem[(int) $itemId] = true;
    }
}
$stockCardHistoryByItem = [];
if (in_array($sectionKey, ['regular', 'donation', 'mhmap'], true)) {
    $historyByItemPeriod = [];
    foreach ($historyRows as $movement) {
        $itemId = $itemIdByLot[(int) $movement['lot_id']] ?? null;
        if ($itemId === null) continue;
        $historyByItemPeriod[$itemId][substr($movement['movement_date'], 0, 7)][] = $movement;
    }
    foreach ($historyByItemPeriod as $itemId => $periodMovements) {
        ksort($periodMovements);
        $historyBalance = $firstItemBeginningByItem[(int) $itemId] ?? 0.0;
        $historyBasePeriod = $firstItemPeriodByItem[(int) $itemId] ?? null;
        foreach ($periodMovements as $historyPeriod => $periodRows) {
            if ($historyBasePeriod !== null && $historyPeriod < $historyBasePeriod) continue;
            $historyEntries = [];
            $historyBeginning = $historyBalance;
            foreach ($periodRows as $historyMovement) {
                $historyIn = in_array($historyMovement['movement_type'], ['in', 'adjustment_in'], true);
                $historyOut = in_array($historyMovement['movement_type'], ['out', 'adjustment_out'], true);
                $historyReference = (string) ($historyMovement['reference'] ?? '');
                $historyRemarks = (string) ($historyMovement['remarks'] ?? '');
                $historyDays = (string) ($historyMovement['days_to_consume'] ?? '');
                if ($historyOut && (
                    trim($historyReference) === 'Daily consumption'
                    || trim($historyRemarks) === 'Entered directly in inventory table'
                )) $historyReference = '';
                if (trim($historyRemarks) === 'Entered directly in inventory table') $historyRemarks = '';
                if (trim($historyDays) === '__daily_consumption_cell__') $historyDays = '';
                $historyEntries[] = [
                    'movementId' => (int) $historyMovement['movement_id'],
                    'date' => $historyMovement['movement_date'],
                    'receipt' => $historyIn ? (float) $historyMovement['quantity'] : 0,
                    'issue' => $historyOut ? (float) $historyMovement['quantity'] : 0,
                    'reference' => $historyReference,
                    'remarks' => $historyRemarks,
                    'party' => $historyMovement['counterparty'] ?? '',
                    'office' => $historyOut ? ($historyMovement['counterparty'] ?? '') : '',
                    'days' => $historyDays,
                ];
                $historyBalance += $historyIn
                    ? (float) $historyMovement['quantity']
                    : ($historyOut ? -(float) $historyMovement['quantity'] : 0.0);
            }
            $stockCardHistoryByItem[(int) $itemId][] = [
                'period' => $historyPeriod,
                'beginning' => $historyBeginning,
                'entries' => $historyEntries,
            ];
        }
    }
}
$displayReceiptsByItem = [];
$displayReceiptsCarryForwardByItem = [];
$displayReceiptsRemovedMovementIdsByItem = [];
$currentDisplayReceipts = [];
$priorDisplayReceipts = [];
$collectDisplayReceipt = static function (array &$target, array $movement) use ($itemIdByLot): void {
    if (!in_array($movement['movement_type'], ['in', 'adjustment_in'], true)) return;
    $itemId = $itemIdByLot[(int) $movement['lot_id']] ?? null;
    if ($itemId === null) return;
    $vendor = trim((string) ($movement['counterparty'] ?? ''));
    if ($vendor === '') $vendor = trim((string) ($movement['reference'] ?? ''));
    $target[$itemId][] = [
        'movementId' => (int) $movement['movement_id'],
        'date' => $movement['movement_date'],
        'qty' => (float) $movement['quantity'],
        'vendor' => $vendor,
    ];
};
foreach ($movementRows as $movement) $collectDisplayReceipt($currentDisplayReceipts, $movement);
foreach ($historyRows as $movement) {
    if (!in_array($movement['movement_type'], ['in', 'adjustment_in'], true)) continue;
    $itemId = $itemIdByLot[(int) $movement['lot_id']] ?? null;
    if ($itemId === null) continue;
    $receipt = [];
    $collectDisplayReceipt($receipt, $movement);
    if ($receipt) $priorDisplayReceipts[$itemId][substr($movement['movement_date'], 0, 7)][] = $receipt[$itemId][0];
}
$deliverySnapshotQuery = $connection->prepare(
    'SELECT rows_json FROM monthly_delivery_snapshots WHERE item_id = :item_id AND year = :year AND month = :month'
);
$priorDeliverySnapshotQuery = $connection->prepare(
    'SELECT year, month, rows_json FROM monthly_delivery_snapshots
     WHERE item_id = :item_id
       AND (year < :year OR (year = :same_year AND month < :month))
     ORDER BY year DESC, month DESC LIMIT 1'
);
foreach ($items as $item) {
    $itemId = (int) $item['item_id'];
    $deliverySnapshotQuery->execute(['item_id' => $itemId, 'year' => $year, 'month' => $month]);
    $snapshotRows = $deliverySnapshotQuery->fetchColumn();
    $priorDisplayRows = [];
    $sourceReceiptsByMovementId = [];
    $priorPeriod = (new DateTimeImmutable($period . '-01'))->modify('-1 month')->format('Y-m');

    // A snapshot stores the carryover rows as they appeared in that month.
    // Include real receipts from that month onward to rebuild the previous
    // month's full delivery display for the selected month.
    $priorDeliverySnapshotQuery->execute([
        'item_id' => $itemId,
        'year' => $year,
        'same_year' => $year,
        'month' => $month,
    ]);
    $priorSnapshot = $priorDeliverySnapshotQuery->fetch(PDO::FETCH_ASSOC);
    if ($priorSnapshot) {
        $priorSnapshotData = json_decode((string) $priorSnapshot['rows_json'], true, 512, JSON_THROW_ON_ERROR);
        $priorRemovedMovementIds = [];
        if (is_array($priorSnapshotData) && !array_is_list($priorSnapshotData)) {
            $priorDisplayRows = is_array($priorSnapshotData['deliveries'] ?? null) ? $priorSnapshotData['deliveries'] : [];
            $priorRemovedMovementIds = array_values(array_unique(array_map('intval', $priorSnapshotData['removedMovementIds'] ?? [])));
        } else {
            $priorDisplayRows = is_array($priorSnapshotData) ? $priorSnapshotData : [];
        }
        $priorPeriods = $priorDisplayReceipts[$itemId] ?? [];
        ksort($priorPeriods);
        $includedMovementIds = [];
        foreach ($priorDisplayRows as $priorRow) {
            $priorMovementId = (int) ($priorRow['movementId'] ?? 0);
            if ($priorMovementId > 0) $includedMovementIds[$priorMovementId] = true;
        }
        foreach ($priorPeriods as $receiptPeriod => $receipts) {
            if ($receiptPeriod > $priorPeriod) continue;
            foreach ($receipts as $receipt) {
                $receiptMovementId = (int) ($receipt['movementId'] ?? 0);
                if ($receiptMovementId > 0) $sourceReceiptsByMovementId[$receiptMovementId] = $receipt;
                if (($receiptMovementId > 0 && isset($includedMovementIds[$receiptMovementId]))
                    || in_array($receiptMovementId, $priorRemovedMovementIds, true)) continue;
                $priorDisplayRows[] = $receipt;
                if ($receiptMovementId > 0) $includedMovementIds[$receiptMovementId] = true;
            }
        }
        $priorDisplayRows = array_values(array_filter(
            $priorDisplayRows,
            static fn (array $row): bool => !in_array((int) ($row['movementId'] ?? 0), $priorRemovedMovementIds, true)
        ));
    } else {
        $priorPeriods = $priorDisplayReceipts[$itemId] ?? [];
        ksort($priorPeriods);
        foreach ($priorPeriods as $receiptPeriod => $receipts) {
            if ($receiptPeriod > $priorPeriod) continue;
            foreach ($receipts as $receipt) {
                $receiptMovementId = (int) ($receipt['movementId'] ?? 0);
                if ($receiptMovementId > 0) $sourceReceiptsByMovementId[$receiptMovementId] = $receipt;
                $priorDisplayRows[] = $receipt;
            }
        }
        $priorRemovedMovementIds = [];
    }
    foreach ($priorDisplayRows as &$priorRow) $priorRow['carryForward'] = true;
    unset($priorRow);

    $currentRows = array_values(array_filter(
        $currentDisplayReceipts[$itemId] ?? [],
        static fn (array $receipt): bool => substr((string) ($receipt['date'] ?? ''), 0, 7) === $period
    ));
    foreach ($currentRows as &$currentRow) $currentRow['carryForward'] = false;
    unset($currentRow);

    if ($snapshotRows !== false) {
        $savedSnapshot = json_decode((string) $snapshotRows, true, 512, JSON_THROW_ON_ERROR);
        if (is_array($savedSnapshot) && !array_is_list($savedSnapshot)) {
            $savedRows = is_array($savedSnapshot['deliveries'] ?? null) ? $savedSnapshot['deliveries'] : [];
            $savedRemovedIds = array_values(array_unique(array_map('intval', $savedSnapshot['removedMovementIds'] ?? [])));
            $priorRemovedMovementIds = array_values(array_unique(array_merge($priorRemovedMovementIds, $savedRemovedIds)));
            $savedWithoutMovementId = [];
            foreach ($savedRows as $savedRow) {
                $savedMovementId = (int) ($savedRow['movementId'] ?? 0);
                if ($savedMovementId <= 0) $savedWithoutMovementId[] = $savedRow;
            }
            $mergedRows = [];
            foreach ($priorDisplayRows as $sourceRow) {
                $sourceMovementId = (int) ($sourceRow['movementId'] ?? 0);
                if ($sourceMovementId > 0 && in_array($sourceMovementId, $priorRemovedMovementIds, true)) continue;
                if ($sourceMovementId > 0) {
                    // The snapshot preserves whether a receipt was removed,
                    // but its supplier/date/quantity come from the live
                    // movement so edits in the source month appear in later
                    // months too.
                    if (isset($sourceReceiptsByMovementId[$sourceMovementId])) {
                        $mergedRows[] = $sourceReceiptsByMovementId[$sourceMovementId];
                    }
                    continue;
                }
                $mergedRows[] = $sourceRow;
            }
            $priorDisplayRows = array_merge($mergedRows, $savedWithoutMovementId);
        } else {
            // Support snapshots written by older app builds.
            $priorDisplayRows = is_array($savedSnapshot) ? $savedSnapshot : [];
        }
    }

    foreach ($priorDisplayRows as &$savedRow) $savedRow['carryForward'] = true;
    unset($savedRow);
    $displayReceiptsByItem[$itemId] = array_merge($priorDisplayRows, $currentRows);
    $displayReceiptsByItem[$itemId . ':from_movements'] = false;
    $displayReceiptsCarryForwardByItem[$itemId] = count($priorDisplayRows) > 0 || count($priorRemovedMovementIds) > 0 || $snapshotRows !== false;
    $displayReceiptsRemovedMovementIdsByItem[$itemId] = $priorRemovedMovementIds;
}

$rows = [];
$priorBalanceSnapshotQuery = $connection->prepare(
    'SELECT 1 FROM monthly_balances
     WHERE lot_id = :lot_id
       AND (year < :year OR (year = :same_year AND month < :month))
     LIMIT 1'
);
$priorMonthBalanceQuery = $connection->prepare(
    'SELECT year, month, beginning_balance FROM monthly_balances
     WHERE lot_id = :lot_id
       AND (year < :year OR (year = :same_year AND month <= :month))
     ORDER BY year DESC, month DESC LIMIT 1'
);
$priorMonthMovementTotalQuery = $connection->prepare(
    'SELECT COALESCE(SUM(CASE
         WHEN movement_type IN (\'in\', \'adjustment_in\') THEN quantity
         WHEN movement_type IN (\'out\', \'adjustment_out\') THEN -quantity
         ELSE 0 END), 0)
     FROM stock_movements
     WHERE lot_id = :lot_id AND movement_date >= :start_date AND movement_date < :end_date
       AND voided_at IS NULL'
);
$priorPeriod = (new DateTimeImmutable($firstDay))->modify('-1 month');
$priorPeriodStart = $priorPeriod->format('Y-m-01');
foreach ($items as $item) {
    $lotId = $item['lot_id'] === null ? null : (int) $item['lot_id'];
    $hasPriorBalanceSnapshot = false;
    $priorEndingBalance = 0.0;
    if ($lotId !== null) {
        $priorBalanceSnapshotQuery->execute([
            'lot_id' => $lotId,
            'year' => $year,
            'same_year' => $year,
            'month' => $month,
        ]);
        $hasPriorBalanceSnapshot = $priorBalanceSnapshotQuery->fetchColumn() !== false;
        $priorMonthBalanceQuery->execute([
            'lot_id' => $lotId,
            'year' => (int) $priorPeriod->format('Y'),
            'same_year' => (int) $priorPeriod->format('Y'),
            'month' => (int) $priorPeriod->format('n'),
        ]);
        $priorMonthBalance = $priorMonthBalanceQuery->fetch(PDO::FETCH_ASSOC);
        $priorBalanceStart = $priorMonthBalance
            ? sprintf('%04d-%02d-01', (int) $priorMonthBalance['year'], (int) $priorMonthBalance['month'])
            : '1000-01-01';
        $priorEndingBalance = $priorMonthBalance ? (float) $priorMonthBalance['beginning_balance'] : 0.0;
        $priorMonthMovementTotalQuery->execute([
            'lot_id' => $lotId,
            'start_date' => $priorBalanceStart,
            'end_date' => $firstDay,
        ]);
        $priorEndingBalance += (float) $priorMonthMovementTotalQuery->fetchColumn();
    }
    $beginning = (float) $item['beginning_balance'];
    if ($lotId !== null) {
        $snapshotStart = $item['snapshot_start'];
        foreach ($historyByLot[$lotId] ?? [] as $historicalMovement) {
            if ($snapshotStart !== null && $historicalMovement['movement_date'] < $snapshotStart) {
                continue;
            }
            $historicalType = $historicalMovement['movement_type'];
            $historicalQuantity = (float) $historicalMovement['quantity'];
            if (in_array($historicalType, ['in', 'adjustment_in'], true)) {
                $beginning += $historicalQuantity;
            } elseif (in_array($historicalType, ['out', 'adjustment_out'], true)) {
                $beginning -= $historicalQuantity;
            }
        }
    }
    $daily = [];
    $deliveries = [];
    $stockCardEntries = [];
    $stockCardHistory = in_array($sectionKey, ['regular', 'donation', 'mhmap'], true)
        ? ($stockCardHistoryByItem[(int) $item['item_id']] ?? [])
        : [];
    $ending = $beginning;
    $monthlyConsumption = 0.0;

    if (!in_array($sectionKey, ['regular', 'donation', 'mhmap'], true) && $lotId !== null) {
        $historyPeriods = array_values(array_filter(
            array_keys($historyByLotPeriod[$lotId] ?? []),
            static fn (string $historyPeriod): bool => $historyPeriod < $period
        ));
        sort($historyPeriods);
        $historyBalanceQuery = $connection->prepare(
            'SELECT beginning_balance FROM monthly_balances
             WHERE lot_id = :lot_id AND year = :year AND month = :month'
        );
        $rollingHistoryBalance = null;
        foreach ($historyPeriods as $historyPeriod) {
            [$historyYear, $historyMonth] = array_map('intval', explode('-', $historyPeriod));
            $historyBalanceQuery->execute([
                'lot_id' => $lotId,
                'year' => $historyYear,
                'month' => $historyMonth,
            ]);
            $savedHistoryBeginning = $historyBalanceQuery->fetchColumn();
            if ($savedHistoryBeginning !== false) {
                $rollingHistoryBalance = (float) $savedHistoryBeginning;
            } elseif ($rollingHistoryBalance === null) {
                $rollingHistoryBalance = 0.0;
            }
            $historyBeginning = $rollingHistoryBalance;
            $historyEntries = [];
            foreach ($historyByLotPeriod[$lotId][$historyPeriod] ?? [] as $historyMovement) {
                $historyIn = in_array($historyMovement['movement_type'], ['in', 'adjustment_in'], true);
                $historyOut = in_array($historyMovement['movement_type'], ['out', 'adjustment_out'], true);
                $historyQuantity = (float) $historyMovement['quantity'];
                $historyReference = (string) ($historyMovement['reference'] ?? '');
                if ($historyOut && (
                    trim($historyReference) === 'Daily consumption'
                    || trim((string) ($historyMovement['days_to_consume'] ?? '')) === '__daily_consumption_cell__'
                    || trim((string) ($historyMovement['remarks'] ?? '')) === 'Entered directly in inventory table'
                )) $historyReference = '';
                $historyRemarks = trim((string) ($historyMovement['remarks'] ?? '')) === 'Entered directly in inventory table'
                    ? ''
                    : ($historyMovement['remarks'] ?? '');
                $historyDays = trim((string) ($historyMovement['days_to_consume'] ?? '')) === '__daily_consumption_cell__'
                    ? ''
                    : ($historyMovement['days_to_consume'] ?? '');
                $rollingHistoryBalance += ($historyIn ? $historyQuantity : 0) - ($historyOut ? $historyQuantity : 0);
                $historyEntries[] = [
                    'movementId' => (int) $historyMovement['movement_id'],
                    'date' => $historyMovement['movement_date'],
                    'receipt' => $historyIn ? $historyQuantity : 0,
                    'issue' => $historyOut ? $historyQuantity : 0,
                    'reference' => $historyReference,
                    'remarks' => $historyRemarks,
                    'party' => $historyMovement['counterparty'] ?? '',
                    'office' => $historyOut ? ($historyMovement['counterparty'] ?? '') : '',
                    'days' => $historyDays,
                ];
            }
            $stockCardHistory[] = [
                'period' => $historyPeriod,
                'beginning' => $historyBeginning,
                'entries' => $historyEntries,
            ];
        }
    }

    $lotMovements = $lotId === null ? [] : ($movementsByLot[$lotId] ?? []);
    foreach ($lotMovements as $movement) {
        $type = $movement['movement_type'];
        $quantity = (float) $movement['quantity'];
        $date = $movement['movement_date'];
        $isIn = in_array($type, ['in', 'adjustment_in'], true);
        $isOut = in_array($type, ['out', 'adjustment_out'], true);
        $party = trim((string) ($movement['counterparty'] ?? ''));
        $reference = (string) ($movement['reference'] ?? '');
        $daysToConsume = (string) ($movement['days_to_consume'] ?? '');
        if ($isOut && (
            trim($reference) === 'Daily consumption'
            || trim($daysToConsume) === '__daily_consumption_cell__'
            || trim((string) ($movement['remarks'] ?? '')) === 'Entered directly in inventory table'
        )) $reference = '';
        if (trim($daysToConsume) === '__daily_consumption_cell__') $daysToConsume = '';
        $movementRemarks = trim((string) ($movement['remarks'] ?? '')) === 'Entered directly in inventory table'
            ? ''
            : ($movement['remarks'] ?? '');
        if ($isIn && $party === '' && trim($reference) !== '') {
            // Legacy Stock Card receipts put the supplier in Reference.
            $party = $reference;
            $reference = '';
        }

        if ($isIn) {
            $ending += $quantity;
        } elseif ($isOut) {
            $ending -= $quantity;
        }
        if ($type === 'out') {
            $day = (int) substr($date, 8, 2);
            $daily[$day] = ($daily[$day] ?? 0) + $quantity;
            $monthlyConsumption += $quantity;
        }
        if ($type === 'in') {
            $deliveries[] = [
                'movementId' => (int) $movement['movement_id'],
                'date' => $date,
                'qty' => $quantity,
                'vendor' => $party,
            ];
        }

        $stockCardEntries[] = [
            'movementId' => (int) $movement['movement_id'],
            'lotId' => $lotId,
            'date' => $date,
            'receipt' => $isIn ? $quantity : 0,
            'issue' => $isOut ? $quantity : 0,
            'reference' => $reference,
            'remarks' => $movementRemarks,
            'party' => $party,
            'office' => $isOut ? ($movement['counterparty'] ?? '') : '',
            'daysToConsume' => $daysToConsume,
            'days' => $daysToConsume,
        ];
    }

    $rows[] = [
        'id' => $lotId === null ? (int) $item['item_id'] : $lotId,
        'no' => (int) $item['item_id'],
        'itemId' => (int) $item['item_id'],
        'lotId' => $lotId,
        'stockNo' => $item['stock_no'],
        'name' => $item['item_name'],
        'createdAt' => $item['created_at'],
        'unit' => $item['unit_of_measure'],
        'price' => (float) $item['unit_price'],
        'dpri' => (float) $item['dpri_price'],
        'category' => $item['category_name'] ?? '',
        'other' => $item['other_category'] ?? '',
        'expiry' => $item['expiry_date'],
        'lotStartPeriod' => $item['lot_start_period'],
        'lot' => $item['lot_number'],
        'beginning' => $beginning,
        'hasPriorBalanceSnapshot' => $hasPriorBalanceSnapshot,
        'priorEndingBalance' => $priorEndingBalance,
        'ending' => $ending,
        'monthly' => $monthlyConsumption,
        'daily' => $daily,
        'deliveries' => $deliveries,
        'displayDeliveries' => $displayReceiptsByItem[(int) $item['item_id']] ?? [],
        'displayDeliveriesFromMovements' => $displayReceiptsByItem[(int) $item['item_id'] . ':from_movements'] ?? false,
        'displayDeliveriesCarryForward' => $displayReceiptsCarryForwardByItem[(int) $item['item_id']] ?? false,
        'displayDeliveriesRemovedMovementIds' => $displayReceiptsRemovedMovementIdsByItem[(int) $item['item_id']] ?? [],
        'stockCardEntries' => $stockCardEntries,
        'stockCardHistory' => $stockCardHistory,
    ];
}

// Keep the displayed prior-month balance consistent across lots. The selected
// month's saved opening remains authoritative so a later-period opening is not
// overwritten when an earlier month changes.
$rowIndexesByItem = [];
foreach ($rows as $index => $row) {
    $rowIndexesByItem[(int) $row['itemId']][] = $index;
}
foreach ($rowIndexesByItem as $itemId => $indexes) {
    if (!in_array($sectionKey, ['regular', 'donation', 'mhmap'], true)) continue;
    if (empty($hasPriorItemEndingByItem[$itemId])) continue;
    $expectedOpening = (float) $priorItemEndingByItem[$itemId];
    $rowOpeningTotal = 0.0;
    foreach ($indexes as $index) $rowOpeningTotal += (float) $rows[$index]['beginning'];
    $openingDelta = $expectedOpening - $rowOpeningTotal;
    if (abs($openingDelta) > 0.0005) {
        // Keep enough opening stock on each lot to cover that lot's current
        // month's issues. Otherwise the item total can be correct while the
        // edit form shows a negative balance on the lot with the stock-out.
        $requiredOpeningByIndex = [];
        foreach ($indexes as $index) {
            $entries = $rows[$index]['stockCardEntries'] ?? [];
            usort($entries, static function (array $left, array $right): int {
                $dateOrder = strcmp((string) ($left['date'] ?? ''), (string) ($right['date'] ?? ''));
                return $dateOrder !== 0
                    ? $dateOrder
                    : ((int) ($left['movementId'] ?? 0) <=> (int) ($right['movementId'] ?? 0));
            });
            $runningMovementBalance = 0.0;
            $requiredOpening = 0.0;
            foreach ($entries as $entry) {
                $runningMovementBalance += (float) ($entry['receipt'] ?? 0) - (float) ($entry['issue'] ?? 0);
                $requiredOpening = max($requiredOpening, -$runningMovementBalance);
            }
            $requiredOpeningByIndex[$index] = $requiredOpening;
        }

        if ($openingDelta > 0) {
            $openingIndexes = $indexes;
            usort($openingIndexes, static fn (int $left, int $right): int =>
                ($requiredOpeningByIndex[$right] ?? 0) <=> ($requiredOpeningByIndex[$left] ?? 0)
            );
            $targetIndex = $openingIndexes[0];
            $rows[$targetIndex]['beginning'] += $openingDelta;
            $rows[$targetIndex]['ending'] += $openingDelta;
        } else {
            $remaining = -$openingDelta;
            $openingIndexes = $indexes;
            // First remove duplicated opening from lots whose stock is not
            // needed to cover current issues, then use any remaining surplus.
            usort($openingIndexes, static function (int $left, int $right) use (&$rows, $requiredOpeningByIndex): int {
                $leftSurplus = max(0.0, (float) $rows[$left]['beginning'] - ($requiredOpeningByIndex[$left] ?? 0));
                $rightSurplus = max(0.0, (float) $rows[$right]['beginning'] - ($requiredOpeningByIndex[$right] ?? 0));
                return $rightSurplus <=> $leftSurplus;
            });
            foreach ($openingIndexes as $index) {
                $surplus = max(0.0, (float) $rows[$index]['beginning'] - ($requiredOpeningByIndex[$index] ?? 0));
                $reduction = min($surplus, $remaining);
                $rows[$index]['beginning'] -= $reduction;
                $rows[$index]['ending'] -= $reduction;
                $remaining -= $reduction;
                if ($remaining <= 0.0005) break;
            }

            if ($remaining > 0.0005) {
                $fallbackIndexes = $indexes;
                usort($fallbackIndexes, static fn (int $left, int $right): int =>
                    (float) $rows[$right]['beginning'] <=> (float) $rows[$left]['beginning']
                );
                foreach ($fallbackIndexes as $index) {
                    $reduction = min((float) $rows[$index]['beginning'], $remaining);
                    $rows[$index]['beginning'] -= $reduction;
                    $rows[$index]['ending'] -= $reduction;
                    $remaining -= $reduction;
                    if ($remaining <= 0.0005) break;
                }
            }
        }
    }

    $rowPriorTotal = 0.0;
    foreach ($indexes as $index) {
        $rowPriorTotal += (float) $rows[$index]['priorEndingBalance'];
    }

    $priorDelta = $expectedOpening - $rowPriorTotal;
    if (abs($priorDelta) > 0.0005) {
        if ($priorDelta > 0) {
            $rows[$indexes[0]]['priorEndingBalance'] += $priorDelta;
        } else {
            $remaining = -$priorDelta;
            $priorIndexes = $indexes;
            usort($priorIndexes, static fn (int $left, int $right): int =>
                (float) $rows[$right]['priorEndingBalance'] <=> (float) $rows[$left]['priorEndingBalance']
            );
            foreach ($priorIndexes as $index) {
                $reduction = min((float) $rows[$index]['priorEndingBalance'], $remaining);
                $rows[$index]['priorEndingBalance'] -= $reduction;
                $remaining -= $reduction;
                if ($remaining <= 0.0005) break;
            }
        }
    }

}

$consumptionSnapshotQuery = $connection->prepare(
    'SELECT c.item_id, c.quantity, c.dpri_price
     FROM monthly_consumption_snapshots c
     JOIN items i ON i.item_id = c.item_id
     JOIN stock_types s ON s.stock_type_id = i.stock_type_id
     WHERE s.name = :section AND c.year = :year AND c.month = :month'
);
$consumptionSnapshotQuery->execute(['section' => $sectionNames[$sectionKey], 'year' => $year, 'month' => $month]);
$consumptionSnapshots = [];
foreach ($consumptionSnapshotQuery->fetchAll(PDO::FETCH_ASSOC) as $snapshot) {
    $consumptionSnapshots[(int) $snapshot['item_id']] = [
        'quantity' => (float) $snapshot['quantity'],
        'dpri' => (float) $snapshot['dpri_price'],
    ];
}
foreach ($rowIndexesByItem as $itemId => $indexes) {
    if (!array_key_exists($itemId, $consumptionSnapshots) || $indexes === []) continue;
    $rows[$indexes[0]]['monthly'] = $consumptionSnapshots[$itemId]['quantity'];
    $rows[$indexes[0]]['annualDpri'] = $consumptionSnapshots[$itemId]['dpri'];
    foreach (array_slice($indexes, 1) as $index) $rows[$index]['monthly'] = 0.0;
}

api_json(200, [
    'section' => $sectionKey,
    'month' => $period,
    'rows' => $rows,
    'user' => ['id' => $user['id'], 'username' => $user['username']],
]);
