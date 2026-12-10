<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

api_require_method('GET');
api_require_roles(['admin', 'pharmacist']);

try {
    $connection = api_db();
    $query = $connection->query(
        'SELECT YEAR(m.movement_date) AS year,
                SUM(m.quantity) AS units_moved
         FROM stock_movements m
         JOIN item_lots l ON l.lot_id = m.lot_id
         JOIN items i ON i.item_id = l.item_id
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE m.movement_date >= \'2026-01-01\'
           AND m.voided_at IS NULL
           AND m.movement_type IN (\'in\', \'adjustment_in\', \'out\', \'adjustment_out\')
           AND s.name IN (\'Regular\', \'Donation\', \'MHMAP\')
         GROUP BY YEAR(m.movement_date)
         ORDER BY year'
    );
    $rows = array_map(static fn(array $row): array => [
        'year' => (int) $row['year'],
        'unitsMoved' => (float) $row['units_moved'],
    ], $query->fetchAll(PDO::FETCH_ASSOC));
} catch (PDOException $error) {
    error_log('Yearly stock movement summary failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not load yearly stock movement totals.']);
}

api_json(200, ['rows' => $rows]);
