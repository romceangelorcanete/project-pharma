<?php
declare(strict_types=1);

/** Recalculate the affected month's opening and all later saved openings. */
function carry_forward_lot_balances(PDO $connection, int $lotId, int $year, int $month): void
{
    $periodStart = sprintf('%04d-%02d-01', $year, $month);
    $baseQuery = $connection->prepare(
        'SELECT year, month, beginning_balance FROM monthly_balances
         WHERE lot_id = :lot_id
           AND (year < :year OR (year = :same_year AND month <= :month))
         ORDER BY year DESC, month DESC LIMIT 1'
    );
    $baseQuery->execute([
        'lot_id' => $lotId,
        'year' => $year,
        'same_year' => $year,
        'month' => $month,
    ]);
    $base = $baseQuery->fetch(PDO::FETCH_ASSOC);
    $baseStart = $base
        ? sprintf('%04d-%02d-01', (int) $base['year'], (int) $base['month'])
        : '1000-01-01';
    $balance = $base ? (float) $base['beginning_balance'] : 0.0;

    $movementTotal = $connection->prepare(
        'SELECT COALESCE(SUM(CASE
             WHEN movement_type IN (\'in\', \'adjustment_in\') THEN quantity
             WHEN movement_type IN (\'out\', \'adjustment_out\') THEN -quantity
             ELSE 0 END), 0)
         FROM stock_movements
         WHERE lot_id = :lot_id AND movement_date >= :start_date
           AND movement_date < :end_date AND voided_at IS NULL'
    );
    $movementTotal->execute([
        'lot_id' => $lotId,
        'start_date' => $baseStart,
        'end_date' => $periodStart,
    ]);
    $balance += (float) $movementTotal->fetchColumn();

    // Persist the calculated opening even when this is the lot's first saved month.
    $saveCurrent = $connection->prepare(
        'INSERT INTO monthly_balances (lot_id, year, month, beginning_balance)
         VALUES (:lot_id, :year, :month, :beginning_balance)
         ON DUPLICATE KEY UPDATE beginning_balance = VALUES(beginning_balance)'
    );
    $saveCurrent->execute([
        'lot_id' => $lotId,
        'year' => $year,
        'month' => $month,
        'beginning_balance' => $balance,
    ]);

    $futureQuery = $connection->prepare(
        'SELECT year, month FROM monthly_balances
         WHERE lot_id = :lot_id
           AND (year > :year OR (year = :same_year AND month > :month))
         ORDER BY year, month'
    );
    $futureQuery->execute([
        'lot_id' => $lotId,
        'year' => $year,
        'same_year' => $year,
        'month' => $month,
    ]);
    $update = $connection->prepare(
        'UPDATE monthly_balances
         SET beginning_balance = :beginning_balance
         WHERE lot_id = :lot_id AND year = :year AND month = :month'
    );
    foreach ($futureQuery->fetchAll(PDO::FETCH_ASSOC) as $snapshot) {
        $snapshotYear = (int) $snapshot['year'];
        $snapshotMonth = (int) $snapshot['month'];
        $snapshotStart = sprintf('%04d-%02d-01', $snapshotYear, $snapshotMonth);
        $movementTotal->execute([
            'lot_id' => $lotId,
            'start_date' => $periodStart,
            'end_date' => $snapshotStart,
        ]);
        $balance += (float) $movementTotal->fetchColumn();
        $update->execute([
            'beginning_balance' => $balance,
            'lot_id' => $lotId,
            'year' => $snapshotYear,
            'month' => $snapshotMonth,
        ]);
    }
}
