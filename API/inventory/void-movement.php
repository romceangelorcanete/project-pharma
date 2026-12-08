<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';
require_once __DIR__ . '/carry-forward.php';
api_require_method('POST');
$user = api_require_roles(['admin', 'pharmacist']);
api_require_csrf();
$body = api_json_body();
$movementId = filter_var($body['id'] ?? null, FILTER_VALIDATE_INT);
$reason = trim(is_string($body['reason'] ?? null) ? $body['reason'] : '');
if ($movementId === false || $movementId < 1 || $reason === '' || mb_strlen($reason) > 255) {
    api_json(422, ['error' => 'Choose a movement and enter a reason of up to 255 characters.']);
}

$connection = api_db();
try {
    $connection->beginTransaction();
    $movementQuery = $connection->prepare(
        'SELECT m.movement_id, m.lot_id, m.movement_type, m.movement_date,
                m.quantity, m.counterparty, m.reference, m.remarks,
                m.days_to_consume, m.voided_at, m.reverses_movement_id,
                i.item_name, s.name AS section
         FROM stock_movements m
         JOIN item_lots l ON l.lot_id = m.lot_id
         JOIN items i ON i.item_id = l.item_id
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE m.movement_id = :movement_id
         FOR UPDATE'
    );
    $movementQuery->execute(['movement_id' => $movementId]);
    $movement = $movementQuery->fetch();
    if (!$movement) {
        $connection->rollBack();
        api_json(404, ['error' => 'Movement not found.']);
    }
    if ($movement['voided_at'] !== null || $movement['reverses_movement_id'] !== null) {
        $connection->rollBack();
        api_json(409, ['error' => 'This movement has already been reversed or is itself a reversal.']);
    }
    $alreadyReversed = $connection->prepare(
        'SELECT movement_id FROM stock_movements WHERE reverses_movement_id = :movement_id LIMIT 1 FOR UPDATE'
    );
    $alreadyReversed->execute(['movement_id' => $movementId]);
    if ($alreadyReversed->fetchColumn()) {
        $connection->rollBack();
        api_json(409, ['error' => 'This movement has already been reversed.']);
    }

    $lotId = (int) $movement['lot_id'];
    $date = $movement['movement_date'];
    $period = substr($date, 0, 7);
    $year = (int) substr($date, 0, 4);
    $month = (int) substr($date, 5, 2);
    $snapshotQuery = $connection->prepare(
        'SELECT year, month, beginning_balance FROM monthly_balances
         WHERE lot_id = :lot_id AND (year < :year OR (year = :same_year AND month <= :month))
         ORDER BY year DESC, month DESC LIMIT 1'
    );
    $snapshotQuery->execute(['lot_id' => $lotId, 'year' => $year, 'same_year' => $year, 'month' => $month]);
    $snapshot = $snapshotQuery->fetch();
    $openingBalance = $snapshot ? (float) $snapshot['beginning_balance'] : 0.0;
    $startDate = $snapshot
        ? sprintf('%04d-%02d-01', (int) $snapshot['year'], (int) $snapshot['month'])
        : '1000-01-01';
    $endDate = (new DateTimeImmutable($period . '-01'))->modify('+1 month')->format('Y-m-d');
    $ledgerQuery = $connection->prepare(
        'SELECT movement_id, movement_type, movement_date, quantity
         FROM stock_movements
         WHERE lot_id = :lot_id AND movement_date >= :start_date
           AND movement_date < :end_date AND voided_at IS NULL
         ORDER BY movement_date, movement_id FOR UPDATE'
    );
    $ledgerQuery->execute(['lot_id' => $lotId, 'start_date' => $startDate, 'end_date' => $endDate]);
    $ledger = $ledgerQuery->fetchAll();
    $ledger = array_values(array_filter($ledger, static fn (array $entry): bool => (int) $entry['movement_id'] !== $movementId));
    usort($ledger, static fn (array $left, array $right): int =>
        strcmp($left['movement_date'], $right['movement_date']) ?: ((int) $left['movement_id'] <=> (int) $right['movement_id'])
    );
    $balance = $openingBalance;
    foreach ($ledger as $entry) {
        $isIn = in_array($entry['movement_type'], ['in', 'adjustment_in'], true);
        $balance += ($isIn ? 1 : -1) * (float) $entry['quantity'];
        if ($balance < -0.0005) {
            $connection->rollBack();
            api_json(409, ['error' => 'Voiding this movement would make the stock balance negative later in the month. Void the dependent stock-out first.']);
        }
    }

    $connection->prepare(
        'UPDATE stock_movements SET voided_at = NOW(), voided_by = :user_id, void_reason = :reason
         WHERE movement_id = :movement_id AND voided_at IS NULL'
    )->execute(['user_id' => $user['id'], 'reason' => $reason, 'movement_id' => $movementId]);
    $audit = $connection->prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, before_data, after_data)
         VALUES (:user_id, :action, :entity_type, :entity_id, :before_data, :after_data)'
    );
    $audit->execute([
        'user_id' => $user['id'],
        'action' => 'stock.void',
        'entity_type' => 'stock_movement',
        'entity_id' => $movementId,
        'before_data' => json_encode(['movementId' => $movementId, 'type' => $movement['movement_type'], 'quantity' => (float) $movement['quantity']], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
        'after_data' => json_encode(['voided' => true, 'reason' => $reason], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
    ]);
    $originalDelta = in_array($movement['movement_type'], ['in', 'adjustment_in'], true)
        ? (float) $movement['quantity'] : -(float) $movement['quantity'];
    carry_forward_lot_balances($connection, $lotId, $year, $month, -$originalDelta);
    $connection->commit();
} catch (PDOException $error) {
    if ($connection->inTransaction()) $connection->rollBack();
    error_log('Inventory movement reversal failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not reverse this stock movement.']);
}

api_json(200, ['message' => 'Movement voided.']);
