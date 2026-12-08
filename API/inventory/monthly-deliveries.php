<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

api_require_method('POST');
$user = api_require_roles(['admin', 'pharmacist']);
api_require_csrf();
$body = api_json_body();

$itemId = filter_var($body['itemId'] ?? null, FILTER_VALIDATE_INT);
$month = trim(is_string($body['month'] ?? null) ? $body['month'] : '');
$section = strtolower(trim(is_string($body['section'] ?? null) ? $body['section'] : ''));
$deliveries = $body['deliveries'] ?? null;
$removedMovementIds = $body['removedMovementIds'] ?? [];
$sectionNames = ['regular' => 'Regular', 'donation' => 'Donation', 'mhmap' => 'MHMAP'];
if (!isset($sectionNames[$section]) || $itemId === false || $itemId === null || $itemId < 1
    || !preg_match('/^(\d{4})-(0[1-9]|1[0-2])$/', $month, $monthParts)
    || !is_array($deliveries) || count($deliveries) > 100
    || !is_array($removedMovementIds) || count($removedMovementIds) > 100) {
    api_json(422, ['error' => 'Check the item, month, and delivery rows.']);
}

$normalized = [];
foreach ($deliveries as $delivery) {
    if (!is_array($delivery)) api_json(422, ['error' => 'Each delivery row must be an object.']);
    $date = trim(is_string($delivery['date'] ?? null) ? $delivery['date'] : '');
    $quantity = $delivery['qty'] ?? 0;
    $vendor = trim(is_string($delivery['vendor'] ?? null) ? $delivery['vendor'] : '');
    if ($date !== '' && (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $date, $dateParts)
        || !checkdate((int) $dateParts[2], (int) $dateParts[3], (int) $dateParts[1]))) {
        api_json(422, ['error' => 'Delivery date must be a valid calendar date.']);
    }
    if (!is_numeric($quantity) || !is_finite((float) $quantity) || (float) $quantity < 0
        || mb_strlen($vendor) > 255) {
        api_json(422, ['error' => 'Check each delivery quantity and supplier.']);
    }
    if ($date === '' && (float) $quantity === 0.0 && $vendor === '') continue;
    $movementId = filter_var($delivery['movementId'] ?? null, FILTER_VALIDATE_INT);
    $normalized[] = [
        'movementId' => $movementId !== false && $movementId !== null && $movementId > 0 ? $movementId : null,
        'date' => $date,
        'qty' => (float) $quantity,
        'vendor' => $vendor,
    ];
}
$normalizedRemovedIds = [];
foreach ($removedMovementIds as $movementId) {
    $validMovementId = filter_var($movementId, FILTER_VALIDATE_INT);
    if ($validMovementId === false || $validMovementId === null || $validMovementId < 1) {
        api_json(422, ['error' => 'Removed delivery IDs must be positive stock movement IDs.']);
    }
    $normalizedRemovedIds[] = $validMovementId;
}
$normalizedRemovedIds = array_values(array_unique($normalizedRemovedIds));

try {
    $connection = api_db();
    $itemQuery = $connection->prepare(
        'SELECT i.item_id FROM items i
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE i.item_id = :item_id AND s.name = :section AND i.is_active = 1'
    );
    $itemQuery->execute(['item_id' => $itemId, 'section' => $sectionNames[$section]]);
    if (!$itemQuery->fetchColumn()) api_json(404, ['error' => ucfirst($section) . ' inventory item not found.']);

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
    // Keep source receipts in the snapshot even if the browser's carry-forward
    // list is stale or incomplete. Explicitly removed movement IDs remain out.
    $deliveriesByMovementId = [];
    $manualDeliveries = [];
    foreach ($normalized as $delivery) {
        $movementId = (int) ($delivery['movementId'] ?? 0);
        if ($movementId > 0) $deliveriesByMovementId[$movementId] = $delivery;
        else $manualDeliveries[] = $delivery;
    }
    $priorReceiptsQuery = $connection->prepare(
        'SELECT m.movement_id, m.movement_date, m.quantity,
                COALESCE(NULLIF(m.counterparty, \'\'), m.reference, \'\') AS vendor
         FROM stock_movements m
         JOIN item_lots l ON l.lot_id = m.lot_id
         WHERE l.item_id = :item_id
           AND m.movement_type IN (\'in\', \'adjustment_in\')
           AND m.movement_date < :first_day
           AND m.voided_at IS NULL
         ORDER BY m.movement_date, m.movement_id'
    );
    $priorReceiptsQuery->execute(['item_id' => $itemId, 'first_day' => $month . '-01']);
    foreach ($priorReceiptsQuery->fetchAll(PDO::FETCH_ASSOC) as $receipt) {
        $movementId = (int) $receipt['movement_id'];
        if (in_array($movementId, $normalizedRemovedIds, true)) continue;
        $deliveriesByMovementId[$movementId] = [
            'movementId' => $movementId,
            'date' => (string) $receipt['movement_date'],
            'qty' => (float) $receipt['quantity'],
            'vendor' => (string) $receipt['vendor'],
        ];
    }
    $normalized = array_merge(array_values($deliveriesByMovementId), $manualDeliveries);
    $save = $connection->prepare(
        'INSERT INTO monthly_delivery_snapshots (item_id, year, month, rows_json, updated_by)
         VALUES (:item_id, :year, :month, :rows_json, :updated_by)
         ON DUPLICATE KEY UPDATE rows_json = VALUES(rows_json), updated_by = VALUES(updated_by)'
    );
    $save->execute([
        'item_id' => $itemId,
        'year' => (int) $monthParts[1],
        'month' => (int) $monthParts[2],
        'rows_json' => json_encode([
            'deliveries' => $normalized,
            'removedMovementIds' => $normalizedRemovedIds,
        ], JSON_THROW_ON_ERROR),
        'updated_by' => (int) $user['id'],
    ]);
} catch (PDOException $error) {
    error_log('Monthly delivery snapshot save failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not save monthly delivery rows.']);
}

api_json(200, ['saved' => true, 'deliveries' => $normalized, 'removedMovementIds' => $normalizedRemovedIds]);
