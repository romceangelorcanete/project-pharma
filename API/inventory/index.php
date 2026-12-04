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
    $itemsQuery = $connection->prepare(
        'SELECT i.item_id, i.stock_no, i.item_name, i.unit_of_measure,
                i.unit_price, i.dpri_price, i.other_category,
                c.name AS category_name, l.lot_id, l.lot_number, l.expiry_date,
                COALESCE(b.beginning_balance, 0) AS beginning_balance,
                CASE WHEN b.lot_id IS NULL THEN NULL
                     ELSE CONCAT(b.year, \'-\', LPAD(b.month, 2, \'0\'), \'-01\')
                END AS snapshot_start
         FROM stock_types s
         JOIN items i ON i.stock_type_id = s.stock_type_id AND i.is_active = 1
         LEFT JOIN categories c ON c.category_id = i.category_id
         LEFT JOIN item_lots l ON l.item_id = i.item_id AND l.is_active = 1
         LEFT JOIN monthly_balances b
           ON b.lot_id = l.lot_id
          AND b.year = (
              SELECT MAX(snapshot_year.year)
              FROM monthly_balances snapshot_year
              WHERE snapshot_year.lot_id = l.lot_id
                AND snapshot_year.year <= :snapshot_year_limit
          )
          AND b.month = (
              SELECT MAX(snapshot_month.month)
              FROM monthly_balances snapshot_month
              WHERE snapshot_month.lot_id = l.lot_id
                AND snapshot_month.year = b.year
                AND (snapshot_month.year < :snapshot_cutoff_year
                     OR snapshot_month.month <= :snapshot_cutoff_month)
          )
         WHERE s.name = :section
         ORDER BY i.item_name, l.expiry_date, l.lot_number'
    );
    $itemsQuery->execute([
        'snapshot_year_limit' => $year,
        'snapshot_cutoff_year' => $year,
        'snapshot_cutoff_month' => $month,
        'section' => $sectionNames[$sectionKey],
    ]);
    $items = $itemsQuery->fetchAll();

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

$rows = [];
foreach ($items as $item) {
    $lotId = $item['lot_id'] === null ? null : (int) $item['lot_id'];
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
    $stockCardHistory = [];
    $ending = $beginning;
    $monthlyConsumption = 0.0;

    if ($lotId !== null && $item['snapshot_start'] !== null) {
        $historyCursor = new DateTimeImmutable($item['snapshot_start']);
        $historyBalance = (float) $item['beginning_balance'];
        while ($historyCursor->format('Y-m') < $period) {
            $historyPeriod = $historyCursor->format('Y-m');
            $historyEntries = [];
            foreach ($historyByLotPeriod[$lotId][$historyPeriod] ?? [] as $historyMovement) {
                $historyIn = in_array($historyMovement['movement_type'], ['in', 'adjustment_in'], true);
                $historyOut = in_array($historyMovement['movement_type'], ['out', 'adjustment_out'], true);
                $historyQuantity = (float) $historyMovement['quantity'];
                $historyBalance += ($historyIn ? $historyQuantity : 0) - ($historyOut ? $historyQuantity : 0);
                $historyEntries[] = [
                    'movementId' => (int) $historyMovement['movement_id'],
                    'date' => $historyMovement['movement_date'],
                    'receipt' => $historyIn ? $historyQuantity : 0,
                    'issue' => $historyOut ? $historyQuantity : 0,
                    'reference' => $historyMovement['reference'] ?? '',
                    'remarks' => $historyMovement['remarks'] ?? '',
                    'party' => $historyMovement['counterparty'] ?? '',
                    'office' => $historyOut ? ($historyMovement['counterparty'] ?? '') : '',
                    'days' => $historyMovement['days_to_consume'] ?? '',
                ];
            }
            $stockCardHistory[] = [
                'period' => $historyPeriod,
                'beginning' => $historyBalance - array_sum(array_map(
                    static fn (array $entry): float => (float) $entry['receipt'] - (float) $entry['issue'],
                    $historyEntries
                )),
                'entries' => $historyEntries,
            ];
            $historyCursor = $historyCursor->modify('+1 month');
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
                'date' => $date,
                'qty' => $quantity,
                'vendor' => $party,
            ];
        }

        $stockCardEntries[] = [
            'movementId' => (int) $movement['movement_id'],
            'date' => $date,
            'receipt' => $isIn ? $quantity : 0,
            'issue' => $isOut ? $quantity : 0,
            'reference' => $reference,
            'remarks' => $movement['remarks'] ?? '',
            'party' => $party,
            'office' => $isOut ? ($movement['counterparty'] ?? '') : '',
            'daysToConsume' => $movement['days_to_consume'] ?? '',
            'days' => $movement['days_to_consume'] ?? '',
        ];
    }

    $rows[] = [
        'id' => $lotId === null ? (int) $item['item_id'] : $lotId,
        'no' => (int) $item['item_id'],
        'itemId' => (int) $item['item_id'],
        'lotId' => $lotId,
        'stockNo' => $item['stock_no'],
        'name' => $item['item_name'],
        'unit' => $item['unit_of_measure'],
        'price' => (float) $item['unit_price'],
        'dpri' => (float) $item['dpri_price'],
        'category' => $item['category_name'] ?? '',
        'other' => $item['other_category'] ?? '',
        'expiry' => $item['expiry_date'],
        'lot' => $item['lot_number'],
        'beginning' => $beginning,
        'ending' => $ending,
        'monthly' => $monthlyConsumption,
        'daily' => $daily,
        'deliveries' => $deliveries,
        'stockCardEntries' => $stockCardEntries,
        'stockCardHistory' => $stockCardHistory,
    ];
}

api_json(200, [
    'section' => $sectionKey,
    'month' => $period,
    'rows' => $rows,
    'user' => ['id' => $user['id'], 'username' => $user['username']],
]);
