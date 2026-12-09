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
if (!isset($sections[$sectionKey]) || $itemId === false || $itemId < 1) {
    api_json(422, ['error' => 'Select a valid item to permanently delete.']);
}

$connection = api_db();
try {
    $connection->beginTransaction();
    $itemQuery = $connection->prepare(
        'SELECT i.item_id, i.item_name, i.stock_no, s.name AS section
         FROM items i
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE i.item_id = :item_id AND i.is_active = 1
         FOR UPDATE'
    );
    $itemQuery->execute(['item_id' => $itemId]);
    $item = $itemQuery->fetch();
    if (!$item || $item['section'] !== $sections[$sectionKey]) {
        $connection->rollBack();
        api_json(404, ['error' => 'The item was not found in this section.']);
    }

    // Annual import rows have no item foreign key. Prefer the workbook's
    // stock number, but clear all same-name rows if this is the last active
    // item with that name in this section (older imports can carry stale IDs).
    $sameNameItemQuery = $connection->prepare(
        'SELECT COUNT(*)
         FROM items i
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE i.is_active = 1 AND i.item_id <> :item_id
           AND s.name = :section_name
           AND LOWER(TRIM(i.item_name)) = LOWER(TRIM(:item_name))'
    );
    $sameNameItemQuery->execute([
        'item_id' => $itemId,
        'section_name' => $item['section'],
        'item_name' => $item['item_name'],
    ]);
    $hasAnotherSameNameItem = (int) $sameNameItemQuery->fetchColumn() > 0;
    $deleteConsumptionSql =
        'DELETE FROM monthly_consumption_import_rows
         WHERE section_name = :section_name
           AND LOWER(TRIM(item_name)) = LOWER(TRIM(:item_name))';
    if ($hasAnotherSameNameItem) {
        $deleteConsumptionSql .= ' AND (stock_no = :stock_no OR stock_no = \'\')';
    }
    $deleteConsumptionRows = $connection->prepare($deleteConsumptionSql);
    $deleteConsumptionParams = [
        'section_name' => $item['section'],
        'item_name' => $item['item_name'],
    ];
    if ($hasAnotherSameNameItem) {
        $deleteConsumptionParams['stock_no'] = (string) $item['stock_no'];
    }
    $deleteConsumptionRows->execute($deleteConsumptionParams);
    $deletedConsumptionRows = $deleteConsumptionRows->rowCount();

    $lotQuery = $connection->prepare(
        'SELECT lot_id, lot_number FROM item_lots WHERE item_id = :item_id FOR UPDATE'
    );
    $lotQuery->execute(['item_id' => $itemId]);
    $lots = $lotQuery->fetchAll();
    $lotIds = array_map(static fn(array $lot): int => (int) $lot['lot_id'], $lots);
    $movementIds = [];

    if ($lotIds !== []) {
        $lotBindings = [];
        $lotPlaceholders = [];
        foreach ($lotIds as $index => $lotId) {
            $key = 'lot_' . $index;
            $lotPlaceholders[] = ':' . $key;
            $lotBindings[$key] = $lotId;
        }
        $lotIn = implode(', ', $lotPlaceholders);

        $movementQuery = $connection->prepare(
            'SELECT movement_id FROM stock_movements WHERE lot_id IN (' . $lotIn . ') FOR UPDATE'
        );
        $movementQuery->execute($lotBindings);
        $movementIds = array_map('intval', array_column($movementQuery->fetchAll(), 'movement_id'));

        if ($movementIds !== []) {
            $movementBindings = [];
            $movementPlaceholders = [];
            foreach ($movementIds as $index => $movementId) {
                $key = 'movement_' . $index;
                $movementPlaceholders[] = ':' . $key;
                $movementBindings[$key] = $movementId;
            }
            $movementIn = implode(', ', $movementPlaceholders);
            $crossReferenceQuery = $connection->prepare(
                'SELECT COUNT(*) FROM stock_movements
                 WHERE reverses_movement_id IN (' . $movementIn . ')
                   AND lot_id NOT IN (' . $lotIn . ')'
            );
            $crossReferenceQuery->execute($movementBindings + $lotBindings);
            if ((int) $crossReferenceQuery->fetchColumn() > 0) {
                $connection->rollBack();
                api_json(409, ['error' => 'This item has a reversal linked to another stock item and cannot be deleted.']);
            }

            $unlinkMovements = $connection->prepare(
                'UPDATE stock_movements SET reverses_movement_id = NULL
                 WHERE movement_id IN (' . $movementIn . ')'
            );
            $unlinkMovements->execute($movementBindings);

            $deleteMovementAudit = $connection->prepare(
                'DELETE FROM audit_logs
                 WHERE entity_type = \'stock_movement\' AND entity_id IN (' . $movementIn . ')'
            );
            $deleteMovementAudit->execute($movementBindings);

            $deleteMovements = $connection->prepare(
                'DELETE FROM stock_movements WHERE movement_id IN (' . $movementIn . ')'
            );
            $deleteMovements->execute($movementBindings);
        }

        $deleteCountEntries = $connection->prepare(
            'DELETE FROM physical_count_items WHERE lot_id IN (' . $lotIn . ')'
        );
        $deleteCountEntries->execute($lotBindings);
        $deleteBalances = $connection->prepare(
            'DELETE FROM monthly_balances WHERE lot_id IN (' . $lotIn . ')'
        );
        $deleteBalances->execute($lotBindings);
        $deleteLots = $connection->prepare(
            'DELETE FROM item_lots WHERE lot_id IN (' . $lotIn . ')'
        );
        $deleteLots->execute($lotBindings);
    }

    $deleteItem = $connection->prepare('DELETE FROM items WHERE item_id = :item_id');
    $deleteItem->execute(['item_id' => $itemId]);
    $audit = $connection->prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, before_data, after_data)
         VALUES (:user_id, \'item.deleted\', \'item\', :item_id, :before_data, :after_data)'
    );
    $audit->execute([
        'user_id' => $user['id'],
        'item_id' => $itemId,
        'before_data' => json_encode([
            'item' => $item,
            'lots' => $lots,
            'movementCount' => count($movementIds),
            'monthlyConsumptionRows' => $deletedConsumptionRows,
        ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
        'after_data' => json_encode(['deleted' => true], JSON_THROW_ON_ERROR),
    ]);
    $connection->commit();
} catch (Throwable $error) {
    if ($connection->inTransaction()) {
        $connection->rollBack();
    }
    error_log('Inventory item deletion failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not permanently delete the inventory item.']);
}

api_json(200, [
    'deleted' => true,
    'itemId' => $itemId,
    'lotCount' => count($lots),
    'movementCount' => count($movementIds),
    'monthlyConsumptionRows' => $deletedConsumptionRows,
]);
