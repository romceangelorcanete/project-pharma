<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

api_require_method('GET');
api_require_roles(['admin', 'pharmacist']);

$sectionKey = strtolower(trim((string) ($_GET['section'] ?? '')));
$sectionNames = ['regular' => 'Regular', 'donation' => 'Donation', 'mhmap' => 'MHMAP'];
if (!isset($sectionNames[$sectionKey])) {
    api_json(400, ['error' => 'Section must be regular, donation, or mhmap.']);
}
$year = filter_var($_GET['year'] ?? null, FILTER_VALIDATE_INT);
if ($year === false || $year < 1000 || $year > 9999) {
    api_json(400, ['error' => 'Year must be a four-digit year.']);
}
$startDate = sprintf('%04d-01-01', $year);
$endDate = sprintf('%04d-01-01', $year + 1);

try {
    $connection = api_db();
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
    $connection->exec(
        'CREATE TABLE IF NOT EXISTS monthly_consumption_import_rows (
            section_name VARCHAR(20) NOT NULL,
            year SMALLINT UNSIGNED NOT NULL,
            month TINYINT UNSIGNED NOT NULL,
            stock_no VARCHAR(50) NOT NULL DEFAULT \'\',
            item_name VARCHAR(255) NOT NULL,
            quantity DECIMAL(14,3) NOT NULL DEFAULT 0,
            dpri_price DECIMAL(12,2) NOT NULL DEFAULT 0,
            source_name VARCHAR(255) NOT NULL,
            updated_by INT UNSIGNED NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (section_name, year, month, stock_no, item_name),
            CONSTRAINT fk_consumption_import_user FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL
        ) ENGINE=InnoDB'
    );
    $consumptionColumns = $connection->query("SHOW COLUMNS FROM monthly_consumption_snapshots LIKE 'dpri_price'");
    if ($consumptionColumns->fetchColumn() === false) {
        $connection->exec('ALTER TABLE monthly_consumption_snapshots ADD COLUMN dpri_price DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER quantity');
    }

    $itemsQuery = $connection->prepare(
        'SELECT i.item_id, i.stock_no, i.item_name, i.unit_price, i.dpri_price,
                EXISTS (
                  SELECT 1 FROM monthly_balances balance_row
                  JOIN item_lots balance_lot ON balance_lot.lot_id = balance_row.lot_id
                  WHERE balance_lot.item_id = i.item_id AND balance_row.year <= :nonzero_balance_year
                    AND balance_row.beginning_balance <> 0
                ) AS has_nonzero_year_balance
         FROM items i
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE s.name = :section AND i.is_active = 1
           AND (
             EXISTS (
               SELECT 1 FROM monthly_balances b JOIN item_lots l ON l.lot_id = b.lot_id
               WHERE l.item_id = i.item_id AND b.year <= :balance_year
             )
             OR EXISTS (
               SELECT 1 FROM stock_movements m JOIN item_lots l ON l.lot_id = m.lot_id
               WHERE l.item_id = i.item_id AND m.movement_date >= :movement_start
                 AND m.movement_date < :movement_end AND m.voided_at IS NULL
             )
             OR EXISTS (
               SELECT 1 FROM monthly_consumption_snapshots c
               WHERE c.item_id = i.item_id AND c.year = :consumption_year
             )
           )
         ORDER BY i.item_name, i.item_id'
    );
    $itemsQuery->execute([
        'section' => $sectionNames[$sectionKey], 'balance_year' => $year,
        'nonzero_balance_year' => $year,
        'movement_start' => $startDate, 'movement_end' => $endDate,
        'consumption_year' => $year,
    ]);
    $rowsByItem = [];
    $balanceItemIds = [];
    foreach ($itemsQuery->fetchAll(PDO::FETCH_ASSOC) as $item) {
        $itemId = (int) $item['item_id'];
        if ((int) $item['has_nonzero_year_balance'] === 1) $balanceItemIds[$itemId] = true;
        $rowsByItem[$itemId] = [
            'id' => $itemId,
            'itemId' => $itemId,
            'no' => (int) $item['stock_no'],
            'stockNo' => $item['stock_no'],
            'name' => $item['item_name'],
            'price' => (float) $item['unit_price'],
            'dpri' => (float) $item['dpri_price'],
            'monthlyByMonth' => array_fill(0, 12, 0.0),
            'annualDpri' => null,
        ];
    }

    $movementQuery = $connection->prepare(
        'SELECT i.item_id, MONTH(m.movement_date) AS month_number, SUM(m.quantity) AS quantity
         FROM stock_movements m
         JOIN item_lots l ON l.lot_id = m.lot_id
         JOIN items i ON i.item_id = l.item_id
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE s.name = :section AND i.is_active = 1 AND m.movement_type = \'out\'
           AND m.movement_date >= :movement_start AND m.movement_date < :movement_end
           AND m.voided_at IS NULL
         GROUP BY i.item_id, MONTH(m.movement_date)'
    );
    $movementQuery->execute([
        'section' => $sectionNames[$sectionKey], 'movement_start' => $startDate, 'movement_end' => $endDate,
    ]);
    $movementItemIds = [];
    $movementQuantitiesByItem = [];
    foreach ($movementQuery->fetchAll(PDO::FETCH_ASSOC) as $movement) {
        $itemId = (int) $movement['item_id'];
        if (isset($rowsByItem[$itemId])) {
            $movementItemIds[$itemId] = true;
            $monthIndex = (int) $movement['month_number'] - 1;
            $quantity = (float) $movement['quantity'];
            $movementQuantitiesByItem[$itemId][$monthIndex] = $quantity;
            $rowsByItem[$itemId]['monthlyByMonth'][$monthIndex] = $quantity;
        }
    }

    $snapshotQuery = $connection->prepare(
        'SELECT c.item_id, c.month, c.quantity, c.dpri_price
         FROM monthly_consumption_snapshots c
         JOIN items i ON i.item_id = c.item_id
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE s.name = :section AND c.year = :year'
    );
    $snapshotQuery->execute(['section' => $sectionNames[$sectionKey], 'year' => $year]);
    $snapshotItemIds = [];
    foreach ($snapshotQuery->fetchAll(PDO::FETCH_ASSOC) as $snapshot) {
        $itemId = (int) $snapshot['item_id'];
        if (!isset($rowsByItem[$itemId])) continue;
        if (!isset($snapshotItemIds[$itemId])) {
            $rowsByItem[$itemId]['monthlyByMonth'] = array_fill(0, 12, 0.0);
        }
        $snapshotItemIds[$itemId] = true;
        $monthIndex = (int) $snapshot['month'] - 1;
        $rowsByItem[$itemId]['monthlyByMonth'][$monthIndex] = (float) $snapshot['quantity'];
        $rowsByItem[$itemId]['annualDpri'] = (float) $snapshot['dpri_price'];
    }

    $importedRowsQuery = $connection->prepare(
        'SELECT stock_no, item_name, year, month, quantity, dpri_price
         FROM monthly_consumption_import_rows
         WHERE section_name = :section AND year <= :year
         ORDER BY year DESC, item_name, stock_no, month'
    );
    $importedRowsQuery->execute(['section' => $sectionNames[$sectionKey], 'year' => $year]);
    $importedRows = $importedRowsQuery->fetchAll(PDO::FETCH_ASSOC);
    $inventoryRowsByItem = $rowsByItem;
    $matchedInventoryItemIds = [];
    if ($importedRows !== []) {
        // Keep the workbook's annual rows, then add only live inventory items
        // with actual outgoing movements that are absent from that workbook.
        $rowsByItem = [];
    } else {
        // Include items with consumption records and items that have
        // nonzero stock in the selected year. Keep zero-balance catalog rows hidden.
        $reportItemIds = $movementItemIds + $snapshotItemIds + $balanceItemIds;
        $rowsByItem = array_filter(
            $inventoryRowsByItem,
            static fn (array $row): bool => isset($reportItemIds[(int) ($row['itemId'] ?? 0)])
        );
    }
    foreach ($importedRows as $importedRow) {
        $stockNo = trim((string) $importedRow['stock_no']);
        $itemName = (string) $importedRow['item_name'];
        $normalizedItemName = mb_strtolower(trim($itemName));
        $matchedKey = null;
        $sameNameKeys = [];
        foreach ($inventoryRowsByItem as $key => $existingRow) {
            $existingStockNo = trim((string) ($existingRow['stockNo'] ?? ''));
            if (mb_strtolower(trim((string) $existingRow['name'])) !== $normalizedItemName) continue;
            $sameNameKeys[] = $key;
            if ($stockNo === '' || $existingStockNo === '' || $existingStockNo === $stockNo) {
                $matchedKey = $key;
                break;
            }
        }
        if ($matchedKey === null && count($sameNameKeys) === 1) $matchedKey = $sameNameKeys[0];
        if ($matchedKey !== null && isset($inventoryRowsByItem[$matchedKey]['itemId'])) {
            $matchedInventoryItemIds[(int) $inventoryRowsByItem[$matchedKey]['itemId']] = true;
        }
        if ($matchedKey !== null && !isset($rowsByItem[$matchedKey])) {
            $rowsByItem[$matchedKey] = $inventoryRowsByItem[$matchedKey];
            $rowsByItem[$matchedKey]['monthlyByMonth'] = array_fill(0, 12, 0.0);
            $rowsByItem[$matchedKey]['annualDpri'] = (float) $importedRow['dpri_price'];
        }
        $rowKey = $matchedKey ?? ('import:' . $stockNo . ':' . mb_strtolower(trim($itemName)));
        if (!isset($rowsByItem[$rowKey])) {
            $rowsByItem[$rowKey] = [
                'id' => $rowKey,
                'itemId' => null,
                'no' => ctype_digit($stockNo) ? (int) $stockNo : $stockNo,
                'stockNo' => $stockNo,
                'name' => $itemName,
                'price' => 0,
                'dpri' => (float) $importedRow['dpri_price'],
                'monthlyByMonth' => array_fill(0, 12, 0.0),
                'annualDpri' => (float) $importedRow['dpri_price'],
            ];
        }
        if ((int) $importedRow['year'] === $year) {
            $monthIndex = (int) $importedRow['month'] - 1;
            $rowsByItem[$rowKey]['monthlyByMonth'][$monthIndex] = (float) $importedRow['quantity'];
            $rowsByItem[$rowKey]['annualDpri'] = (float) $importedRow['dpri_price'];
        } elseif ($rowsByItem[$rowKey]['annualDpri'] === null) {
            // Keep the newest earlier imported item's price for display while
            // leaving the selected year's monthly values empty.
            $rowsByItem[$rowKey]['annualDpri'] = (float) $importedRow['dpri_price'];
        }
    }

    if ($importedRows !== []) {
        foreach (array_keys($balanceItemIds) as $itemId) {
            if (!isset($matchedInventoryItemIds[$itemId]) && isset($inventoryRowsByItem[$itemId])) {
                $rowsByItem[$itemId] = $inventoryRowsByItem[$itemId];
            }
        }
        foreach (array_keys($movementItemIds) as $itemId) {
            if (!isset($matchedInventoryItemIds[$itemId]) && isset($inventoryRowsByItem[$itemId])) {
                $rowsByItem[$itemId] = $inventoryRowsByItem[$itemId];
            }
        }
        foreach ($matchedInventoryItemIds as $itemId => $_matched) {
            if (!isset($rowsByItem[$itemId])) continue;
            foreach ($movementQuantitiesByItem[$itemId] ?? [] as $monthIndex => $quantity) {
                // A new live stock-out fills an empty month in the imported
                // annual report, while a non-zero workbook value stays intact.
                if ((float) $rowsByItem[$itemId]['monthlyByMonth'][$monthIndex] === 0.0) {
                    $rowsByItem[$itemId]['monthlyByMonth'][$monthIndex] = $quantity;
                }
            }
        }
    }

    foreach ($rowsByItem as &$row) {
        if ($row['annualDpri'] === null) $row['annualDpri'] = $row['dpri'];
    }
    unset($row);
} catch (Throwable $error) {
    error_log('Annual monthly consumption query failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not load the annual monthly consumption data.']);
}

api_json(200, ['section' => $sectionKey, 'year' => $year, 'rows' => array_values($rowsByItem)]);
