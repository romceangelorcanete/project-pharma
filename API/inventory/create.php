<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

api_require_method('POST');
$user = api_require_roles(['admin', 'pharmacist']);
api_require_csrf();
$body = api_json_body();

$sections = [
    'regular' => 'Regular',
    'donation' => 'Donation',
    'mhmap' => 'MHMAP',
];
$sectionKey = strtolower(trim(is_string($body['section'] ?? null) ? $body['section'] : ''));
$name = trim(is_string($body['name'] ?? null) ? $body['name'] : '');
$unit = trim(is_string($body['unit'] ?? null) ? $body['unit'] : '');
$stockNo = trim(is_string($body['stockNo'] ?? null) ? $body['stockNo'] : '');
$category = trim(is_string($body['category'] ?? null) ? $body['category'] : '');
$otherCategory = trim(is_string($body['otherCategory'] ?? null) ? $body['otherCategory'] : '');
$month = trim(is_string($body['month'] ?? null) ? $body['month'] : '');
$unitPrice = $body['unitPrice'] ?? 0;
$dpriPrice = $body['dpriPrice'] ?? 0;
$defaultBeginningBalance = $body['beginningBalance'] ?? 0;
$lots = $body['lots'] ?? [];

if (!isset($sections[$sectionKey])) {
    api_json(422, ['error' => 'Choose Regular, Donation, or MHMAP.']);
}
if ($name === '' || mb_strlen($name) > 255) {
    api_json(422, ['error' => 'Item name is required and must be 255 characters or fewer.']);
}
if (mb_strlen($unit) > 50 || mb_strlen($stockNo) > 80 || mb_strlen($category) > 100 || mb_strlen($otherCategory) > 100) {
    api_json(422, ['error' => 'One or more item fields exceed the allowed length.']);
}
if (!preg_match('/^(\d{4})-(0[1-9]|1[0-2])$/', $month, $monthParts)) {
    api_json(422, ['error' => 'Month must use YYYY-MM format.']);
}
foreach (['unit price' => $unitPrice, 'DPRI price' => $dpriPrice] as $label => $value) {
    if (!is_numeric($value) || !is_finite((float) $value) || (float) $value < 0 || (float) $value > 9999999999.99) {
        api_json(422, ['error' => ucfirst($label) . ' must be a valid non-negative amount.']);
    }
}
if (!is_numeric($defaultBeginningBalance) || !is_finite((float) $defaultBeginningBalance) || (float) $defaultBeginningBalance < 0 || (float) $defaultBeginningBalance > 99999999999.999) {
    api_json(422, ['error' => 'Beginning balance must be a valid non-negative quantity.']);
}
if (!is_array($lots) || count($lots) > 100) {
    api_json(422, ['error' => 'Provide between zero and 100 lot rows.']);
}
if ($lots === []) {
    $lots = [['lotNumber' => '', 'expiryDate' => '', 'beginningBalance' => $defaultBeginningBalance]];
}

$normalizedLots = [];
foreach ($lots as $lot) {
    if (!is_array($lot)) {
        api_json(422, ['error' => 'Each lot must be an object.']);
    }
    $lotNumber = trim(is_string($lot['lotNumber'] ?? null) ? $lot['lotNumber'] : '');
    $expiryDate = trim(is_string($lot['expiryDate'] ?? null) ? $lot['expiryDate'] : '');
    $beginningBalance = $lot['beginningBalance'] ?? $defaultBeginningBalance;
    if (mb_strlen($lotNumber) > 100) {
        api_json(422, ['error' => 'Lot number must be 100 characters or fewer.']);
    }
    if ($expiryDate !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $expiryDate)) {
        api_json(422, ['error' => 'Expiry date must use YYYY-MM-DD format.']);
    }
    if (!is_numeric($beginningBalance) || !is_finite((float) $beginningBalance) || (float) $beginningBalance < 0 || (float) $beginningBalance > 99999999999.999) {
        api_json(422, ['error' => 'Beginning balance must be a valid non-negative quantity.']);
    }
    $normalizedLots[] = [
        'lotNumber' => $lotNumber === '' ? null : $lotNumber,
        'expiryDate' => $expiryDate === '' ? null : $expiryDate,
        'beginningBalance' => (float) $beginningBalance,
    ];
}

$connection = api_db();
try {
    $connection->beginTransaction();

    // Serialize item-number allocation within a section. The database's
    // stock_no is the visible section-specific number; item_id stays internal.
    $sectionQuery = $connection->prepare('SELECT stock_type_id FROM stock_types WHERE name = :name FOR UPDATE');
    $sectionQuery->execute(['name' => $sections[$sectionKey]]);
    $stockTypeId = $sectionQuery->fetchColumn();
    if ($stockTypeId === false) {
        throw new RuntimeException('Inventory section is missing from the database.');
    }

    $nextStockNoQuery = $connection->prepare(
        'SELECT COALESCE(MAX(CASE WHEN stock_no REGEXP \'^[0-9]+$\'
                                  THEN CAST(stock_no AS UNSIGNED) ELSE 0 END), 0) + 1
         FROM items WHERE stock_type_id = :stock_type_id AND is_active = 1'
    );
    $nextStockNoQuery->execute(['stock_type_id' => (int) $stockTypeId]);
    $stockNo = (string) $nextStockNoQuery->fetchColumn();

    $categoryId = null;
    if ($category !== '') {
        $categoryQuery = $connection->prepare(
            'INSERT INTO categories (stock_type_id, name, created_by)
             VALUES (:stock_type_id, :name, :created_by)
             ON DUPLICATE KEY UPDATE category_id = LAST_INSERT_ID(category_id)'
        );
        $categoryQuery->execute([
            'stock_type_id' => (int) $stockTypeId,
            'name' => $category,
            'created_by' => $user['id'],
        ]);
        $categoryId = (int) $connection->lastInsertId();
    }

    $itemQuery = $connection->prepare(
        'INSERT INTO items
           (stock_type_id, category_id, item_name, stock_no, unit_of_measure,
            unit_price, dpri_price, other_category, created_by, updated_by)
         VALUES
           (:stock_type_id, :category_id, :item_name, :stock_no, :unit_of_measure,
            :unit_price, :dpri_price, :other_category, :created_by, :updated_by)'
    );
    $itemQuery->execute([
        'stock_type_id' => (int) $stockTypeId,
        'category_id' => $categoryId,
        'item_name' => $name,
        'stock_no' => $stockNo === '' ? null : $stockNo,
        'unit_of_measure' => $unit,
        'unit_price' => (float) $unitPrice,
        'dpri_price' => (float) $dpriPrice,
        'other_category' => $otherCategory === '' ? null : $otherCategory,
        'created_by' => $user['id'],
        'updated_by' => $user['id'],
    ]);
    $itemId = (int) $connection->lastInsertId();

    $lotQuery = $connection->prepare(
        'INSERT INTO item_lots (item_id, lot_number, expiry_date, created_by)
         VALUES (:item_id, :lot_number, :expiry_date, :created_by)'
    );
    $balanceQuery = $connection->prepare(
        'INSERT INTO monthly_balances (lot_id, year, month, beginning_balance, recorded_by)
         VALUES (:lot_id, :year, :month, :beginning_balance, :recorded_by)'
    );
    $createdLots = [];
    foreach ($normalizedLots as $lot) {
        $lotQuery->execute([
            'item_id' => $itemId,
            'lot_number' => $lot['lotNumber'],
            'expiry_date' => $lot['expiryDate'],
            'created_by' => $user['id'],
        ]);
        $lotId = (int) $connection->lastInsertId();
        $balanceQuery->execute([
            'lot_id' => $lotId,
            'year' => (int) $monthParts[1],
            'month' => (int) $monthParts[2],
            'beginning_balance' => $lot['beginningBalance'],
            'recorded_by' => $user['id'],
        ]);
        $createdLots[] = [
            'id' => $lotId,
            'lotNumber' => $lot['lotNumber'],
            'expiryDate' => $lot['expiryDate'],
            'beginningBalance' => $lot['beginningBalance'],
        ];
    }

    $auditQuery = $connection->prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, after_data)
         VALUES (:user_id, :action, :entity_type, :entity_id, :after_data)'
    );
    $auditQuery->execute([
        'user_id' => $user['id'],
        'action' => 'item.created',
        'entity_type' => 'item',
        'entity_id' => $itemId,
        'after_data' => json_encode([
            'section' => $sectionKey,
            'name' => $name,
            'stockNo' => $stockNo,
            'lots' => $createdLots,
        ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
    ]);

    $connection->commit();
} catch (Throwable $error) {
    if ($connection->inTransaction()) {
        $connection->rollBack();
    }
    if ($error instanceof PDOException && $error->getCode() === '23000') {
        api_json(409, ['error' => 'That stock number already exists in this section.']);
    }
    error_log('Inventory item creation failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not save the inventory item.']);
}

api_json(201, [
    'item' => [
        'id' => $itemId,
        'section' => $sectionKey,
        'name' => $name,
        'stockNo' => $stockNo,
        'unit' => $unit,
        'unitPrice' => (float) $unitPrice,
        'dpriPrice' => (float) $dpriPrice,
        'category' => $category,
        'otherCategory' => $otherCategory,
        'lots' => $createdLots,
    ],
]);
