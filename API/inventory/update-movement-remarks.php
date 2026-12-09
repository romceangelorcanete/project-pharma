<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

api_require_method('POST');
$user = api_require_roles(['admin', 'pharmacist']);
api_require_csrf();
$body = api_json_body();
$movementId = filter_var($body['id'] ?? null, FILTER_VALIDATE_INT);
$remarks = is_string($body['remarks'] ?? null) ? trim($body['remarks']) : null;

if ($movementId === false || $movementId < 1 || $remarks === null || mb_strlen($remarks) > 5000) {
    api_json(422, ['error' => 'Enter remarks up to 5,000 characters.']);
}

$connection = api_db();
try {
    $connection->beginTransaction();
    $movementQuery = $connection->prepare(
        'SELECT movement_id, remarks, voided_at
         FROM stock_movements
         WHERE movement_id = :movement_id
         FOR UPDATE'
    );
    $movementQuery->execute(['movement_id' => $movementId]);
    $movement = $movementQuery->fetch(PDO::FETCH_ASSOC);
    if (!$movement) {
        $connection->rollBack();
        api_json(404, ['error' => 'Movement not found.']);
    }
    if ($movement['voided_at'] !== null) {
        $connection->rollBack();
        api_json(409, ['error' => 'Voided movements cannot be edited.']);
    }

    $nextRemarks = $remarks === '' ? null : $remarks;
    $connection->prepare(
        'UPDATE stock_movements SET remarks = :remarks WHERE movement_id = :movement_id'
    )->execute(['remarks' => $nextRemarks, 'movement_id' => $movementId]);
    $connection->prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, before_data, after_data)
         VALUES (:user_id, \'stock_movement.remarks_updated\', \'stock_movement\', :entity_id, :before_data, :after_data)'
    )->execute([
        'user_id' => $user['id'],
        'entity_id' => $movementId,
        'before_data' => json_encode(['remarks' => $movement['remarks']], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
        'after_data' => json_encode(['remarks' => $nextRemarks], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
    ]);
    $connection->commit();
} catch (PDOException $error) {
    if ($connection->inTransaction()) $connection->rollBack();
    error_log('Stock movement remarks update failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not save remarks.']);
}

api_json(200, ['saved' => true, 'id' => $movementId, 'remarks' => $nextRemarks ?? '']);
