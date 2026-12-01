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
if (!isset($sections[$sectionKey]) || $itemId === false || $itemId < 1 || $lotId === false || $lotId < 1) {
    api_json(422, ['error' => 'Select a valid item and lot to archive.']);
}

$connection = api_db();
try {
    $connection->beginTransaction();
    $query = $connection->prepare(
        'SELECT i.item_id, i.item_name, l.lot_id, l.lot_number,
                s.stock_type_id, s.name AS section
         FROM items i
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         JOIN item_lots l ON l.item_id = i.item_id
         WHERE i.item_id = :item_id AND l.lot_id = :lot_id
           AND i.is_active = 1 AND l.is_active = 1
         FOR UPDATE'
    );
    $query->execute(['item_id' => $itemId, 'lot_id' => $lotId]);
    $item = $query->fetch();
    if (!$item || $item['section'] !== $sections[$sectionKey]) {
        $connection->rollBack();
        api_json(404, ['error' => 'The item or lot was not found in this section.']);
    }

    $archiveLot = $connection->prepare('UPDATE item_lots SET is_active = 0 WHERE lot_id = :lot_id');
    $archiveLot->execute(['lot_id' => $lotId]);
    $activeLots = $connection->prepare('SELECT COUNT(*) FROM item_lots WHERE item_id = :item_id AND is_active = 1');
    $activeLots->execute(['item_id' => $itemId]);
    $itemArchived = (int) $activeLots->fetchColumn() === 0;
    if ($itemArchived) {
        $archiveItem = $connection->prepare(
            'UPDATE items SET is_active = 0, updated_by = :updated_by WHERE item_id = :item_id'
        );
        $archiveItem->execute(['updated_by' => $user['id'], 'item_id' => $itemId]);
    }

    $audit = $connection->prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, before_data, after_data)
         VALUES (:user_id, :action, :entity_type, :entity_id, :before_data, :after_data)'
    );
    $audit->execute([
        'user_id' => $user['id'],
        'action' => 'item.archived',
        'entity_type' => 'item',
        'entity_id' => $itemId,
        'before_data' => json_encode($item, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
        'after_data' => json_encode(['lotArchived' => true, 'itemArchived' => $itemArchived], JSON_THROW_ON_ERROR),
    ]);
    $connection->commit();
} catch (PDOException $error) {
    if ($connection->inTransaction()) {
        $connection->rollBack();
    }
    error_log('Inventory item archive failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not archive the inventory item.']);
}

api_json(200, ['archived' => true, 'itemId' => $itemId, 'lotId' => $lotId, 'itemArchived' => $itemArchived]);
