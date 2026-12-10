<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';
require_once __DIR__ . '/carry-forward.php';

api_require_method('POST');
$user = api_require_roles(['admin', 'pharmacist']);
api_require_csrf();
$body = api_json_body();
$period = trim(is_string($body['period'] ?? null) ? $body['period'] : '');
$action = trim(is_string($body['action'] ?? null) ? $body['action'] : 'import');
$sections = $body['sections'] ?? null;
$monthlyConsumption = $body['monthlyConsumption'] ?? [];
$replaceExisting = ($body['replaceExisting'] ?? false) === true;
$sourceName = trim(is_string($body['sourceName'] ?? null) ? $body['sourceName'] : 'Excel workbook');
$sectionNames = ['regular' => 'Regular', 'donation' => 'Donation', 'mhmap' => 'MHMAP'];

if (!preg_match('/^(\d{4})-(0[1-9]|1[0-2])$/', $period, $periodParts)) {
    api_json(422, ['error' => 'Hindi valid ang buwan/taon ng Excel file.']);
}
if (!in_array($action, ['check', 'import'], true)) {
    api_json(422, ['error' => 'Hindi kilala ang Excel import action.']);
}
if ($action === 'import' && (!is_array($sections) || count($sections) > 3)) {
    api_json(422, ['error' => 'Walang mababasang inventory sheets sa Excel file.']);
}
if ($action === 'import' && !is_array($monthlyConsumption)) {
    api_json(422, ['error' => 'Hindi valid ang MONTHLY CONSUMPTION sheet.']);
}
if (mb_strlen($sourceName) > 255) $sourceName = mb_substr($sourceName, 0, 255);

$year = (int) $periodParts[1];
$month = (int) $periodParts[2];
$startDate = sprintf('%04d-%02d-01', $year, $month);
$endDate = (new DateTimeImmutable($startDate))->modify('+1 month')->format('Y-m-d');
$connection = api_db();

try {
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
    $conflictQuery = $connection->prepare(
        'SELECT EXISTS (
             SELECT 1 FROM monthly_balances b
             JOIN item_lots l ON l.lot_id = b.lot_id
             JOIN items i ON i.item_id = l.item_id
             JOIN stock_types s ON s.stock_type_id = i.stock_type_id
             WHERE s.name IN (\'Regular\', \'Donation\', \'MHMAP\') AND b.year = :balance_year AND b.month = :balance_month
         ) OR EXISTS (
             SELECT 1 FROM stock_movements m
             JOIN item_lots l ON l.lot_id = m.lot_id
             JOIN items i ON i.item_id = l.item_id
             JOIN stock_types s ON s.stock_type_id = i.stock_type_id
             WHERE s.name IN (\'Regular\', \'Donation\', \'MHMAP\')
               AND m.movement_date >= :movement_start AND m.movement_date < :movement_end
               AND m.voided_at IS NULL
         )'
    );
    $conflictQuery->execute([
        'balance_year' => $year,
        'balance_month' => $month,
        'movement_start' => $startDate,
        'movement_end' => $endDate,
    ]);
    $hasExistingPeriodData = (bool) $conflictQuery->fetchColumn();
    $existingConsumptionQuery = $connection->prepare(
        'SELECT EXISTS (SELECT 1 FROM monthly_consumption_snapshots WHERE year = :snapshot_year)
             OR EXISTS (SELECT 1 FROM monthly_consumption_import_rows WHERE year = :import_year)'
    );
    $existingConsumptionQuery->execute(['snapshot_year' => $year, 'import_year' => $year]);
    $hasExistingConsumption = (bool) $existingConsumptionQuery->fetchColumn();
    if ($action === 'check') {
        api_json(200, [
            'period' => $period,
            'hasExistingData' => $hasExistingPeriodData,
            'hasExistingConsumption' => $hasExistingConsumption,
        ]);
    }
    if ($hasExistingPeriodData && !$replaceExisting) {
        api_json(409, ['error' => "May laman na ang database para sa {$period}. Piliin ang Replace existing months kung Excel file ang gagamiting bagong source ng buwan na iyon."]);
    }

    $stockTypeQuery = $connection->prepare('SELECT stock_type_id FROM stock_types WHERE name = :name');
    $categoryQuery = $connection->prepare(
        'INSERT INTO categories (stock_type_id, name, created_by)
         VALUES (:stock_type_id, :name, :created_by)
         ON DUPLICATE KEY UPDATE category_id = LAST_INSERT_ID(category_id)'
    );
    $unitQuery = $connection->prepare('SELECT unit_id FROM inventory_units WHERE stock_type_id = :stock_type_id AND unit_name = :unit_name LIMIT 1');
    $findItemQuery = $connection->prepare(
        'SELECT item_id, stock_no FROM items
         WHERE stock_type_id = :stock_type_id AND is_active = 1
           AND LOWER(TRIM(item_name)) = LOWER(TRIM(:item_name))
           AND LOWER(TRIM(unit_of_measure)) = LOWER(TRIM(:unit))
         ORDER BY item_id'
    );
    $insertItemQuery = $connection->prepare(
        'INSERT INTO items (stock_type_id, category_id, item_name, stock_no, unit_id, unit_of_measure,
                            unit_price, dpri_price, other_category, created_by, updated_by)
         VALUES (:stock_type_id, :category_id, :item_name, :stock_no, :unit_id, :unit_of_measure,
                 :unit_price, :dpri_price, :other_category, :created_by, :updated_by)'
    );
    $updateItemQuery = $connection->prepare(
        'UPDATE items SET category_id = :category_id, item_name = :item_name, unit_id = :unit_id,
                          unit_of_measure = :unit_of_measure, unit_price = :unit_price,
                          dpri_price = :dpri_price, other_category = :other_category, updated_by = :updated_by
         WHERE item_id = :item_id'
    );
    $findLotQuery = $connection->prepare(
        'SELECT lot_id FROM item_lots WHERE item_id = :item_id AND lot_number <=> :lot_number AND expiry_date <=> :expiry_date LIMIT 1'
    );
    $insertLotQuery = $connection->prepare(
        'INSERT INTO item_lots (item_id, lot_number, expiry_date, created_by)
         VALUES (:item_id, :lot_number, :expiry_date, :created_by)'
    );
    $movementDeltaQuery = $connection->prepare(
        'SELECT COALESCE(SUM(CASE WHEN movement_type IN (\'in\', \'adjustment_in\') THEN quantity
                                  WHEN movement_type IN (\'out\', \'adjustment_out\') THEN -quantity ELSE 0 END), 0)
         FROM stock_movements m JOIN item_lots l ON l.lot_id = m.lot_id
         WHERE l.item_id = :item_id AND m.movement_date >= :start_date AND m.movement_date < :end_date
           AND m.voided_at IS NULL'
    );
    $firstBalanceQuery = $connection->prepare(
        'SELECT MIN(b.year * 100 + b.month)
         FROM monthly_balances b JOIN item_lots l ON l.lot_id = b.lot_id
         WHERE l.item_id = :item_id'
    );
    $firstOpeningQuery = $connection->prepare(
        'SELECT COALESCE(SUM(b.beginning_balance), 0)
         FROM monthly_balances b JOIN item_lots l ON l.lot_id = b.lot_id
         WHERE l.item_id = :item_id AND b.year = :year AND b.month = :month'
    );
    $historicalDeltaQuery = $connection->prepare(
        'SELECT COALESCE(SUM(CASE WHEN movement_type IN (\'in\', \'adjustment_in\') THEN quantity
                                  WHEN movement_type IN (\'out\', \'adjustment_out\') THEN -quantity ELSE 0 END), 0)
         FROM stock_movements m JOIN item_lots l ON l.lot_id = m.lot_id
         WHERE l.item_id = :item_id AND m.movement_date >= :start_date AND m.movement_date < :end_date
           AND m.voided_at IS NULL'
    );
    $deletePeriodMovements = $connection->prepare(
        'UPDATE stock_movements m JOIN item_lots l ON l.lot_id = m.lot_id
         SET m.voided_at = NOW(), m.voided_by = :user_id, m.void_reason = :reason
         WHERE l.item_id = :item_id AND m.movement_date >= :start_date AND m.movement_date < :end_date
           AND m.voided_at IS NULL'
    );
    $deletePeriodBalances = $connection->prepare(
        'DELETE b FROM monthly_balances b JOIN item_lots l ON l.lot_id = b.lot_id
         WHERE l.item_id = :item_id AND b.year = :year AND b.month = :month'
    );
    $saveBalance = $connection->prepare(
        'INSERT INTO monthly_balances (lot_id, year, month, beginning_balance, recorded_by)
         VALUES (:lot_id, :year, :month, :beginning_balance, :recorded_by)'
    );
    $insertMovement = $connection->prepare(
        'INSERT INTO stock_movements
           (lot_id, movement_type, movement_date, quantity, counterparty, reference, remarks, recorded_by)
         VALUES (:lot_id, :movement_type, :movement_date, :quantity, :counterparty, :reference, :remarks, :recorded_by)'
    );
    $findImportedReceipt = $connection->prepare(
        'SELECT COUNT(*) FROM stock_movements
         WHERE lot_id = :lot_id AND movement_type = \'in\' AND movement_date = :movement_date
           AND quantity = :quantity AND counterparty <=> :counterparty
           AND reference = \'E-STOCK Excel import\' AND voided_at IS NULL'
    );
    $auditQuery = $connection->prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, before_data, after_data)
         VALUES (:user_id, :action, :entity_type, :entity_id, :before_data, :after_data)'
    );
    $findConsumptionItemByNumber = $connection->prepare(
        'SELECT item_id FROM items WHERE stock_type_id = :stock_type_id AND stock_no = :stock_no AND is_active = 1
         AND LOWER(TRIM(item_name)) = LOWER(TRIM(:item_name)) LIMIT 1'
    );
    $findConsumptionItemsByName = $connection->prepare(
        'SELECT item_id FROM items WHERE stock_type_id = :stock_type_id AND is_active = 1
         AND LOWER(TRIM(item_name)) = LOWER(TRIM(:item_name)) ORDER BY item_id'
    );
    $saveConsumption = $connection->prepare(
        'INSERT INTO monthly_consumption_snapshots (item_id, year, month, quantity, dpri_price, source_name, updated_by)
         VALUES (:item_id, :year, :month, :quantity, :dpri_price, :source_name, :updated_by)
         ON DUPLICATE KEY UPDATE quantity = VALUES(quantity), dpri_price = VALUES(dpri_price), source_name = VALUES(source_name),
                                 updated_by = VALUES(updated_by)'
    );
    $saveConsumptionImportRow = $connection->prepare(
        'INSERT INTO monthly_consumption_import_rows
           (section_name, year, month, stock_no, item_name, quantity, dpri_price, source_name, updated_by)
         VALUES (:section_name, :year, :month, :stock_no, :item_name, :quantity, :dpri_price, :source_name, :updated_by)
         ON DUPLICATE KEY UPDATE quantity = VALUES(quantity), dpri_price = VALUES(dpri_price),
                                 source_name = VALUES(source_name), updated_by = VALUES(updated_by)'
    );
    $deleteConsumptionImportRows = $connection->prepare(
        'DELETE FROM monthly_consumption_import_rows WHERE section_name = :section_name AND year = :year'
    );
    $deleteConsumptionSnapshots = $connection->prepare(
        'DELETE c FROM monthly_consumption_snapshots c
         JOIN items i ON i.item_id = c.item_id
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE s.name = :section_name AND c.year = :year'
    );
    $connection->beginTransaction();
    $importedItems = 0;
    $importedMovements = 0;
    $importedConsumptionRows = 0;
    $unmatchedConsumptionRows = 0;
    $periodDeltaByItem = [];
    $allRows = 0;

    if ($replaceExisting) {
        foreach ($sectionNames as $sectionKey => $sectionName) {
            if (!array_key_exists($sectionKey, $monthlyConsumption) || !is_array($monthlyConsumption[$sectionKey])) continue;
            // An empty parsed section can mean its report row did not match an
            // inventory row. Do not erase previously imported annual values.
            if ($monthlyConsumption[$sectionKey] === []) continue;
            $deleteConsumptionImportRows->execute(['section_name' => $sectionName, 'year' => $year]);
            $deleteConsumptionSnapshots->execute(['section_name' => $sectionName, 'year' => $year]);
        }
    }

    foreach ($sectionNames as $sectionKey => $sectionName) {
        $itemRows = $sections[$sectionKey] ?? [];
        if (!is_array($itemRows) || count($itemRows) > 5000) {
            throw new InvalidArgumentException("Hindi valid ang {$sectionName} inventory sheet.");
        }
        if (!$itemRows) continue;
        $stockTypeQuery->execute(['name' => $sectionName]);
        $stockTypeId = $stockTypeQuery->fetchColumn();
        if ($stockTypeId === false) throw new RuntimeException("Walang {$sectionName} inventory type sa database.");
        $stockTypeId = (int) $stockTypeId;

        foreach ($itemRows as $row) {
            if (!is_array($row)) throw new InvalidArgumentException('May invalid na item row sa Excel.');
            $name = trim(is_string($row['name'] ?? null) ? $row['name'] : '');
            $unit = trim(is_string($row['unit'] ?? null) ? $row['unit'] : '');
            if ($name === '' || mb_strlen($name) > 255 || mb_strlen($unit) > 50) {
                throw new InvalidArgumentException("May item row na walang valid na pangalan sa {$sectionName} sheet.");
            }
            foreach (['unitPrice', 'dpriPrice', 'beginningBalance'] as $quantityField) {
                if (!is_numeric($row[$quantityField] ?? 0) || !is_finite((float) ($row[$quantityField] ?? 0))
                    || (float) ($row[$quantityField] ?? 0) < 0) {
                    throw new InvalidArgumentException("May invalid na presyo o beginning balance: {$name}.");
                }
            }
            $allRows++;
            if ($allRows > 10000) throw new InvalidArgumentException('Lumampas sa 10,000 items ang napiling workbook.');

            $categoryName = trim(is_string($row['category'] ?? null) ? $row['category'] : '');
            $categoryId = null;
            if ($categoryName !== '') {
                if (mb_strlen($categoryName) > 100) throw new InvalidArgumentException("Masyadong mahaba ang category para sa {$name}.");
                $categoryQuery->execute(['stock_type_id' => $stockTypeId, 'name' => $categoryName, 'created_by' => $user['id']]);
                $categoryId = (int) $connection->lastInsertId();
            }
            $unitQuery->execute(['stock_type_id' => $stockTypeId, 'unit_name' => $unit]);
            $unitId = $unitQuery->fetchColumn();
            $findItemQuery->execute(['stock_type_id' => $stockTypeId, 'item_name' => $name, 'unit' => $unit]);
            $matches = $findItemQuery->fetchAll(PDO::FETCH_ASSOC);
            $itemId = null;
            if (count($matches) === 1) {
                $itemId = (int) $matches[0]['item_id'];
            } elseif (count($matches) > 1) {
                $sourceStockNo = trim((string) ($row['stockNo'] ?? ''));
                $matchedByNumber = array_values(array_filter($matches, static fn (array $match): bool => (string) ($match['stock_no'] ?? '') === $sourceStockNo));
                if (count($matchedByNumber) !== 1) throw new InvalidArgumentException("Maraming item na kapareho ng pangalan/unit na {$name}; hindi ligtas piliin kung alin ang papalitan.");
                $itemId = (int) $matchedByNumber[0]['item_id'];
            }
            $otherCategory = trim(is_string($row['otherCategory'] ?? null) ? $row['otherCategory'] : '');
            if (mb_strlen($otherCategory) > 100) throw new InvalidArgumentException("Masyadong mahaba ang other category para sa {$name}.");
            if ($itemId === null) {
                $stockNo = trim((string) ($row['stockNo'] ?? ''));
                $stockNo = preg_match('/^\d+$/', $stockNo) ? $stockNo : '';
                if ($stockNo !== '') {
                    $numberCheck = $connection->prepare('SELECT 1 FROM items WHERE stock_type_id = :stock_type_id AND stock_no = :stock_no LIMIT 1');
                    $numberCheck->execute(['stock_type_id' => $stockTypeId, 'stock_no' => $stockNo]);
                    if ($numberCheck->fetchColumn() !== false) $stockNo = '';
                }
                if ($stockNo === '') {
                    $numberQuery = $connection->prepare('SELECT COALESCE(MAX(CASE WHEN stock_no REGEXP \'^[0-9]+$\' THEN CAST(stock_no AS UNSIGNED) ELSE 0 END), 0) + 1 FROM items WHERE stock_type_id = :stock_type_id');
                    $numberQuery->execute(['stock_type_id' => $stockTypeId]);
                    $stockNo = (string) $numberQuery->fetchColumn();
                }
                $insertItemQuery->execute([
                    'stock_type_id' => $stockTypeId, 'category_id' => $categoryId, 'item_name' => $name,
                    'stock_no' => $stockNo, 'unit_id' => $unitId === false ? null : (int) $unitId,
                    'unit_of_measure' => $unit, 'unit_price' => (float) ($row['unitPrice'] ?? 0),
                    'dpri_price' => (float) ($row['dpriPrice'] ?? 0), 'other_category' => $otherCategory ?: null,
                    'created_by' => $user['id'], 'updated_by' => $user['id'],
                ]);
                $itemId = (int) $connection->lastInsertId();
            } else {
                $updateItemQuery->execute([
                    'category_id' => $categoryId, 'item_name' => $name,
                    'unit_id' => $unitId === false ? null : (int) $unitId,
                    'unit_of_measure' => $unit, 'unit_price' => (float) ($row['unitPrice'] ?? 0),
                    'dpri_price' => (float) ($row['dpriPrice'] ?? 0), 'other_category' => $otherCategory ?: null,
                    'updated_by' => $user['id'], 'item_id' => $itemId,
                ]);
            }

            $lotRows = is_array($row['lots'] ?? null) ? $row['lots'] : [];
            if (count($lotRows) > 100) throw new InvalidArgumentException("Masyadong maraming lot ang {$name}.");
            if (!$lotRows) $lotRows = [['lotNumber' => '', 'expiryDate' => '']];
            $lotIds = [];
            foreach ($lotRows as $lotIndex => $lotRow) {
                if (!is_array($lotRow)) throw new InvalidArgumentException("May invalid na lot row para sa {$name}.");
                $lotNumber = trim(is_string($lotRow['lotNumber'] ?? null) ? $lotRow['lotNumber'] : '');
                $expiryDate = trim(is_string($lotRow['expiryDate'] ?? null) ? $lotRow['expiryDate'] : '');
                $lotBeginning = $lotRow['beginningBalance'] ?? ($lotIndex === 0 ? ($row['beginningBalance'] ?? 0) : 0);
                if (!is_numeric($lotBeginning) || !is_finite((float) $lotBeginning) || (float) $lotBeginning < 0) {
                    throw new InvalidArgumentException("May invalid na beginning balance sa lot ng {$name}.");
                }
                if (mb_strlen($lotNumber) > 100 || ($expiryDate !== '' && (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $expiryDate)
                    || !checkdate((int) substr($expiryDate, 5, 2), (int) substr($expiryDate, 8, 2), (int) substr($expiryDate, 0, 4))))) {
                    throw new InvalidArgumentException("May invalid na lot/expiry date para sa {$name}.");
                }
                $lotNumberValue = $lotNumber === '' ? null : $lotNumber;
                $expiryValue = $expiryDate === '' ? null : $expiryDate;
                $findLotQuery->execute(['item_id' => $itemId, 'lot_number' => $lotNumberValue, 'expiry_date' => $expiryValue]);
                $foundLotId = $findLotQuery->fetchColumn();
                if ($foundLotId === false) {
                    $insertLotQuery->execute(['item_id' => $itemId, 'lot_number' => $lotNumberValue, 'expiry_date' => $expiryValue, 'created_by' => $user['id']]);
                    $foundLotId = $connection->lastInsertId();
                }
                $lotIds[] = (int) $foundLotId;
            }
            $lotIds = array_values(array_unique($lotIds));
            if (!$lotIds) throw new RuntimeException("Hindi makagawa ng lot para sa {$name}.");

            $firstBalanceQuery->execute(['item_id' => $itemId]);
            $firstPeriodNumber = (int) $firstBalanceQuery->fetchColumn();
            $historyStart = '1000-01-01';
            $oldOpening = 0.0;
            if ($firstPeriodNumber > 0) {
                $firstYear = intdiv($firstPeriodNumber, 100);
                $firstMonth = $firstPeriodNumber % 100;
                $historyStart = sprintf('%04d-%02d-01', $firstYear, $firstMonth);
                $firstOpeningQuery->execute(['item_id' => $itemId, 'year' => $firstYear, 'month' => $firstMonth]);
                $oldOpening = (float) $firstOpeningQuery->fetchColumn();
            }
            $historicalDeltaQuery->execute(['item_id' => $itemId, 'start_date' => $historyStart, 'end_date' => $endDate]);
            $oldEnding = $oldOpening + (float) $historicalDeltaQuery->fetchColumn();
            $deletePeriodMovements->execute([
                'user_id' => $user['id'], 'reason' => 'Replaced by Excel import: ' . $sourceName,
                'item_id' => $itemId, 'start_date' => $startDate, 'end_date' => $endDate,
            ]);
            $deletePeriodBalances->execute(['item_id' => $itemId, 'year' => $year, 'month' => $month]);

            $beginning = (float) ($row['beginningBalance'] ?? 0);
            foreach ($lotIds as $lotIndex => $lotId) {
                $lotBeginning = (float) ($lotRows[$lotIndex]['beginningBalance'] ?? ($lotIndex === 0 ? $beginning : 0));
                $saveBalance->execute([
                    'lot_id' => $lotId, 'year' => $year, 'month' => $month,
                    'beginning_balance' => $lotBeginning,
                    'recorded_by' => $user['id'],
                ]);
            }

            $receipts = is_array($row['deliveries'] ?? null) ? $row['deliveries'] : [];
            $movementCountForItem = 0;
            $crossPeriodReceiptOccurrences = [];
            foreach ($receipts as $receipt) {
                if (!is_array($receipt)) continue;
                $date = trim(is_string($receipt['date'] ?? null) ? $receipt['date'] : '');
                $qty = $receipt['qty'] ?? 0;
                if (!is_numeric($qty) || !is_finite((float) $qty) || (float) $qty < 0) throw new InvalidArgumentException("May invalid na delivery quantity para sa {$name}.");
                if ((float) $qty <= 0) continue;
                if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)
                    || !checkdate((int) substr($date, 5, 2), (int) substr($date, 8, 2), (int) substr($date, 0, 4))) {
                    throw new InvalidArgumentException("May invalid na delivery date para sa {$name}.");
                }
                $vendor = trim(is_string($receipt['vendor'] ?? null) ? $receipt['vendor'] : '');
                if (mb_strlen($vendor) > 150) $vendor = mb_substr($vendor, 0, 150);
                $lotIndex = max(0, min((int) ($receipt['lotIndex'] ?? 0), count($lotIds) - 1));
                $lotId = $lotIds[$lotIndex];
                if (substr($date, 0, 7) !== $period) {
                    $receiptKey = json_encode([$lotId, $date, (float) $qty, $vendor], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
                    $crossPeriodReceiptOccurrences[$receiptKey] = ($crossPeriodReceiptOccurrences[$receiptKey] ?? 0) + 1;
                    $findImportedReceipt->execute([
                        'lot_id' => $lotId,
                        'movement_date' => $date,
                        'quantity' => (float) $qty,
                        'counterparty' => $vendor === '' ? null : $vendor,
                    ]);
                    if ((int) $findImportedReceipt->fetchColumn() >= $crossPeriodReceiptOccurrences[$receiptKey]) continue;
                }
                $insertMovement->execute([
                    'lot_id' => $lotId, 'movement_type' => 'in', 'movement_date' => $date,
                    'quantity' => (float) $qty, 'counterparty' => $vendor ?: null,
                    'reference' => 'E-STOCK Excel import', 'remarks' => $sourceName,
                    'recorded_by' => $user['id'],
                ]);
                $movementCountForItem++;
            }
            $daily = is_array($row['daily'] ?? null) ? $row['daily'] : [];
            foreach ($daily as $dayValue => $qtyValue) {
                $day = filter_var($dayValue, FILTER_VALIDATE_INT);
                if ($day === false || $day < 1 || $day > (int) (new DateTimeImmutable($endDate))->modify('-1 day')->format('d')) {
                    throw new InvalidArgumentException("May invalid na araw ng consumption para sa {$name}.");
                }
                if (!is_numeric($qtyValue) || !is_finite((float) $qtyValue) || (float) $qtyValue < 0) {
                    throw new InvalidArgumentException("May invalid na stock-out para sa {$name}.");
                }
                if ((float) $qtyValue <= 0) continue;
                $date = sprintf('%04d-%02d-%02d', $year, $month, $day);
                $insertMovement->execute([
                    'lot_id' => $lotIds[0], 'movement_type' => 'out', 'movement_date' => $date,
                    'quantity' => (float) $qtyValue, 'counterparty' => null,
                    'reference' => 'E-STOCK Excel import', 'remarks' => $sourceName,
                    'recorded_by' => $user['id'],
                ]);
                $movementCountForItem++;
            }

            $movementDeltaQuery->execute(['item_id' => $itemId, 'start_date' => $startDate, 'end_date' => $endDate]);
            $newEnding = $beginning + (float) $movementDeltaQuery->fetchColumn();
            $periodDeltaByItem[$itemId] = ['lotId' => $lotIds[0], 'delta' => $newEnding - $oldEnding];
            $auditQuery->execute([
                'user_id' => $user['id'], 'action' => 'inventory.excel_import',
                'entity_type' => 'item', 'entity_id' => $itemId,
                'before_data' => json_encode(['month' => $period, 'endingBalance' => $oldEnding], JSON_THROW_ON_ERROR),
                'after_data' => json_encode([
                    'month' => $period, 'endingBalance' => $newEnding, 'source' => $sourceName,
                    'receiptsAndIssues' => $movementCountForItem,
                ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            ]);
            $importedItems++;
            $importedMovements += $movementCountForItem;
        }
    }

    foreach ($sectionNames as $sectionKey => $sectionName) {
        $consumptionRows = $monthlyConsumption[$sectionKey] ?? [];
        if (!is_array($consumptionRows) || count($consumptionRows) > 5000) {
            throw new InvalidArgumentException("Hindi valid ang {$sectionName} monthly consumption sheet.");
        }
        if (!$consumptionRows) continue;
        $stockTypeQuery->execute(['name' => $sectionName]);
        $stockTypeId = (int) $stockTypeQuery->fetchColumn();
        foreach ($consumptionRows as $consumptionRow) {
            if (!is_array($consumptionRow)) continue;
            $name = trim(is_string($consumptionRow['name'] ?? null) ? $consumptionRow['name'] : '');
            if ($name === '' || mb_strlen($name) > 255) {
                throw new InvalidArgumentException("May invalid na item sa {$sectionName} monthly consumption sheet.");
            }
            $itemId = false;
            $stockNo = trim((string) ($consumptionRow['stockNo'] ?? ''));
            if ($stockNo !== '') {
                $findConsumptionItemByNumber->execute(['stock_type_id' => $stockTypeId, 'stock_no' => $stockNo, 'item_name' => $name]);
                $itemId = $findConsumptionItemByNumber->fetchColumn();
            }
            if ($itemId === false) {
                $findConsumptionItemsByName->execute(['stock_type_id' => $stockTypeId, 'item_name' => $name]);
                $matches = $findConsumptionItemsByName->fetchAll(PDO::FETCH_COLUMN);
                if (count($matches) === 1) $itemId = $matches[0];
            }
            $monthlyValues = $consumptionRow['monthlyByMonth'] ?? null;
            if (!is_array($monthlyValues) || count($monthlyValues) !== 12) {
                throw new InvalidArgumentException("Kulang ang 12 buwan ng consumption para sa {$name}.");
            }
            if ($itemId === false) $unmatchedConsumptionRows++;
            $dpriPrice = $consumptionRow['dpri'] ?? 0;
            if (!is_numeric($dpriPrice) || !is_finite((float) $dpriPrice) || (float) $dpriPrice < 0) {
                throw new InvalidArgumentException("May invalid na DPRI highest para sa {$name}.");
            }
            foreach (array_values($monthlyValues) as $monthIndex => $quantity) {
                if (!is_numeric($quantity) || !is_finite((float) $quantity) || (float) $quantity < 0) {
                    throw new InvalidArgumentException("May invalid na monthly consumption para sa {$name}.");
                }
                $saveConsumptionImportRow->execute([
                    'section_name' => $sectionName, 'year' => $year, 'month' => $monthIndex + 1,
                    'stock_no' => mb_substr($stockNo, 0, 50), 'item_name' => $name,
                    'quantity' => (float) $quantity, 'dpri_price' => (float) $dpriPrice,
                    'source_name' => $sourceName, 'updated_by' => $user['id'],
                ]);
                if ($itemId !== false) {
                    $saveConsumption->execute([
                        'item_id' => (int) $itemId, 'year' => $year, 'month' => $monthIndex + 1,
                        'quantity' => (float) $quantity,
                        'dpri_price' => (float) $dpriPrice,
                        'source_name' => $sourceName,
                        'updated_by' => $user['id'],
                    ]);
                }
                $importedConsumptionRows++;
            }
        }
    }

    foreach ($periodDeltaByItem as $itemId => $change) {
        if (abs($change['delta']) > 0.0005) {
            carry_forward_lot_balances($connection, (int) $change['lotId'], $year, $month, (float) $change['delta']);
        }
    }
    $connection->commit();
} catch (InvalidArgumentException $error) {
    if ($connection->inTransaction()) $connection->rollBack();
    api_json(422, ['error' => $error->getMessage()]);
} catch (Throwable $error) {
    if ($connection->inTransaction()) $connection->rollBack();
    error_log('Excel inventory import failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Hindi na-import ang Excel file. Walang nabagong datos para sa buwang ito.']);
}

api_json(200, [
    'period' => $period,
    'sections' => array_keys(array_intersect_key($sectionNames, $sections)),
    'items' => $importedItems,
    'movements' => $importedMovements,
    'consumptionRows' => $importedConsumptionRows,
    'unmatchedConsumptionRows' => $unmatchedConsumptionRows,
    'replacedExisting' => $hasExistingPeriodData && $replaceExisting,
]);
