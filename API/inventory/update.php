<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

api_require_method('POST');
$user = api_require_roles(['admin', 'pharmacist']);
api_require_csrf();
$body = api_json_body();

$sections = ['regular' => 'Regular', 'donation' => 'Donation', 'mhmap' => 'MHMAP'];
$sectionKey = strtolower(trim(is_string($body['section'] ?? null) ? $body['section'] : ''));
$itemId = filter_var($body['itemId'] ?? null, FILTER_VALIDATE_INT);
$lotId = filter_var($body['lotId'] ?? null, FILTER_VALIDATE_INT);
$month = trim(is_string($body['month'] ?? null) ? $body['month'] : '');
$name = trim(is_string($body['name'] ?? null) ? $body['name'] : '');
$unit = trim(is_string($body['unit'] ?? null) ? $body['unit'] : '');
$category = trim(is_string($body['category'] ?? null) ? $body['category'] : '');
$other = trim(is_string($body['otherCategory'] ?? null) ? $body['otherCategory'] : '');
$unitPrice = $body['unitPrice'] ?? 0;
$dpriPrice = $body['dpriPrice'] ?? 0;
$lotNumber = trim(is_string($body['lotNumber'] ?? null) ? $body['lotNumber'] : '');
$expiryDate = trim(is_string($body['expiryDate'] ?? null) ? $body['expiryDate'] : '');
$beginningBalance = $body['beginningBalance'] ?? 0;

if (!isset($sections[$sectionKey]) || $itemId === false || $itemId < 1 || $lotId === false || $lotId < 1) {
    api_json(422, ['error' => 'Select an existing item and lot.']);
}
if (!preg_match('/^(\d{4})-(0[1-9]|1[0-2])$/', $month, $monthParts)) {
    api_json(422, ['error' => 'Month must use YYYY-MM format.']);
}
if ($name === '' || mb_strlen($name) > 255 || mb_strlen($unit) > 50 || mb_strlen($category) > 100 || mb_strlen($other) > 100 || mb_strlen($lotNumber) > 100) {
    api_json(422, ['error' => 'Check the item fields and their maximum lengths.']);
}
foreach (['unit price' => $unitPrice, 'DPRI price' => $dpriPrice, 'beginning balance' => $beginningBalance] as $label => $value) {
    if (!is_numeric($value) || !is_finite((float) $value) || (float) $value < 0) {
        api_json(422, ['error' => ucfirst($label) . ' must be a non-negative number.']);
    }
}
if ($expiryDate !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $expiryDate)) {
    api_json(422, ['error' => 'Expiry date must use YYYY-MM-DD format.']);
}

$connection = api_db();
try {
    $connection->beginTransaction();
    $currentQuery = $connection->prepare(
        'SELECT i.item_id, i.item_name, i.unit_of_measure, i.unit_price,
                i.dpri_price, i.category_id, i.other_category,
                l.lot_id, l.lot_number, l.expiry_date, s.stock_type_id,
                s.name AS section
         FROM items i
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         JOIN item_lots l ON l.item_id = i.item_id
         WHERE i.item_id = :item_id AND l.lot_id = :lot_id
           AND i.is_active = 1 AND l.is_active = 1
         FOR UPDATE'
    );
    $currentQuery->execute(['item_id' => $itemId, 'lot_id' => $lotId]);
    $current = $currentQuery->fetch();
    if (!$current || $current['section'] !== $sections[$sectionKey]) {
        $connection->rollBack();
        api_json(404, ['error' => 'The item or lot was not found in this section.']);
    }

    $categoryId = null;
    if ($category !== '') {
        $categoryQuery = $connection->prepare(
            'INSERT INTO categories (stock_type_id, name, created_by)
             VALUES (:stock_type_id, :name, :created_by)
             ON DUPLICATE KEY UPDATE category_id = LAST_INSERT_ID(category_id)'
        );
        $categoryQuery->execute([
            'stock_type_id' => (int) $current['stock_type_id'],
            'name' => $category,
            'created_by' => $user['id'],
        ]);
        $categoryId = (int) $connection->lastInsertId();
    }

    $startDate = sprintf('%04d-%02d-01', (int) $monthParts[1], (int) $monthParts[2]);
    $endDate = (new DateTimeImmutable($startDate))->modify('+1 month')->format('Y-m-d');
    $sumQuery = $connection->prepare(
        'SELECT COALESCE(SUM(CASE WHEN movement_type IN (\'in\', \'adjustment_in\') THEN quantity
                                  WHEN movement_type IN (\'out\', \'adjustment_out\') THEN -quantity
                                  ELSE 0 END), 0)
         FROM stock_movements
         WHERE lot_id = :lot_id AND movement_date >= :start_date
           AND movement_date < :end_date AND voided_at IS NULL'
    );
    $sumQuery->execute(['lot_id' => $lotId, 'start_date' => $startDate, 'end_date' => $endDate]);
    $movementNet = (float) $sumQuery->fetchColumn();
    if ((float) $beginningBalance + $movementNet < 0) {
        $connection->rollBack();
        api_json(409, ['error' => 'This beginning balance would make the month-end stock negative.']);
    }

    $updateItem = $connection->prepare(
        'UPDATE items SET item_name = :item_name, unit_of_measure = :unit,
            unit_price = :unit_price, dpri_price = :dpri_price,
            category_id = :category_id, other_category = :other_category,
            updated_by = :updated_by WHERE item_id = :item_id'
    );
    $updateItem->execute([
        'item_name' => $name,
        'unit' => $unit,
        'unit_price' => (float) $unitPrice,
        'dpri_price' => (float) $dpriPrice,
        'category_id' => $categoryId,
        'other_category' => $other === '' ? null : $other,
        'updated_by' => $user['id'],
        'item_id' => $itemId,
    ]);
    $updateLot = $connection->prepare(
        'UPDATE item_lots SET lot_number = :lot_number, expiry_date = :expiry_date
         WHERE lot_id = :lot_id'
    );
    $updateLot->execute([
        'lot_number' => $lotNumber === '' ? null : $lotNumber,
        'expiry_date' => $expiryDate === '' ? null : $expiryDate,
        'lot_id' => $lotId,
    ]);
    $balanceQuery = $connection->prepare(
        'INSERT INTO monthly_balances (lot_id, year, month, beginning_balance, recorded_by)
         VALUES (:lot_id, :year, :month, :beginning_balance, :recorded_by)
         ON DUPLICATE KEY UPDATE beginning_balance = VALUES(beginning_balance), recorded_by = VALUES(recorded_by)'
    );
    $balanceQuery->execute([
        'lot_id' => $lotId,
        'year' => (int) $monthParts[1],
        'month' => (int) $monthParts[2],
        'beginning_balance' => (float) $beginningBalance,
        'recorded_by' => $user['id'],
    ]);
    $audit = $connection->prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, before_data, after_data)
         VALUES (:user_id, :action, :entity_type, :entity_id, :before_data, :after_data)'
    );
    $audit->execute([
        'user_id' => $user['id'],
        'action' => 'item.updated',
        'entity_type' => 'item',
        'entity_id' => $itemId,
        'before_data' => json_encode($current, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
        'after_data' => json_encode([
            'section' => $sectionKey,
            'name' => $name,
            'unit' => $unit,
            'unitPrice' => (float) $unitPrice,
            'dpriPrice' => (float) $dpriPrice,
            'category' => $category,
            'lotNumber' => $lotNumber,
            'expiryDate' => $expiryDate,
            'beginningBalance' => (float) $beginningBalance,
        ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
    ]);
    $connection->commit();
} catch (PDOException $error) {
    if ($connection->inTransaction()) {
        $connection->rollBack();
    }
    error_log('Inventory item update failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not update the inventory item.']);
}

api_json(200, ['updated' => true, 'itemId' => $itemId, 'lotId' => $lotId]);
