<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';
require_once __DIR__ . '/carry-forward.php';

api_require_method('POST');
$user = api_require_roles(['admin', 'pharmacist']);
api_require_csrf();
$body = api_json_body();
$sections = ['regular' => 'Regular', 'donation' => 'Donation', 'mhmap' => 'MHMAP'];
$legacyDailyConsumptionMarker = '__daily_consumption_cell__';
$sectionKey = strtolower(trim(is_string($body['section'] ?? null) ? $body['section'] : ''));
$itemId = filter_var($body['itemId'] ?? null, FILTER_VALIDATE_INT);
$month = trim(is_string($body['month'] ?? null) ? $body['month'] : '');
$day = filter_var($body['day'] ?? null, FILTER_VALIDATE_INT);
$quantity = $body['quantity'] ?? null;

if (!isset($sections[$sectionKey]) || $itemId === false || $itemId < 1
    || !preg_match('/^(\d{4})-(0[1-9]|1[0-2])$/', $month, $monthParts)
    || $day === false || $day < 1
    || $day > (int) (new DateTimeImmutable($month . '-01'))->modify('last day of this month')->format('d')) {
    api_json(422, ['error' => 'Choose a valid section, item, month, and day.']);
}
if (!is_numeric($quantity) || !is_finite((float) $quantity) || (float) $quantity < 0
    || (float) $quantity > 99999999999.999
    || abs((float) $quantity - round((float) $quantity, 3)) > 0.0000001) {
    api_json(422, ['error' => 'Consumption must be a non-negative quantity with no more than three decimal places.']);
}

$quantity = round((float) $quantity, 3);
$year = (int) $monthParts[1];
$monthNumber = (int) $monthParts[2];
$date = sprintf('%s-%02d', $month, $day);
$startDate = $month . '-01';
$endDate = (new DateTimeImmutable($startDate))->modify('+1 month')->format('Y-m-d');
$connection = api_db();

try {
    $connection->beginTransaction();
    $itemQuery = $connection->prepare(
        'SELECT i.item_id FROM items i
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE i.item_id = :item_id AND i.is_active = 1 AND s.name = :section
         FOR UPDATE'
    );
    $itemQuery->execute(['item_id' => $itemId, 'section' => $sections[$sectionKey]]);
    if ($itemQuery->fetchColumn() === false) {
        $connection->rollBack();
        api_json(404, ['error' => 'The item was not found in that inventory section.']);
    }

    $lotQuery = $connection->prepare(
        'SELECT lot_id, lot_number, expiry_date FROM item_lots
         WHERE item_id = :item_id
         ORDER BY (expiry_date IS NULL), expiry_date, lot_id
         FOR UPDATE'
    );
    $lotQuery->execute(['item_id' => $itemId]);
    $lots = $lotQuery->fetchAll(PDO::FETCH_ASSOC);
    if ($lots === []) {
        $connection->rollBack();
        api_json(409, ['error' => 'Add and save a lot before entering daily consumption.']);
    }

    $openingQuery = $connection->prepare(
        'SELECT year, month, beginning_balance FROM monthly_balances
         WHERE lot_id = :lot_id
           AND (year < :year OR (year = :same_year AND month <= :month))
         ORDER BY year DESC, month DESC LIMIT 1 FOR UPDATE'
    );
    $timelineQuery = $connection->prepare(
        'SELECT movement_type, movement_date, quantity FROM stock_movements
         WHERE lot_id = :lot_id AND movement_date >= :start_date
           AND movement_date <= :end_date AND voided_at IS NULL
         ORDER BY movement_date, movement_id FOR UPDATE'
    );
    $availableByLot = [];
    $balanceStartByLot = [];
    foreach ($lots as $lot) {
        $lotId = (int) $lot['lot_id'];
        $openingQuery->execute([
            'lot_id' => $lotId, 'year' => $year, 'same_year' => $year, 'month' => $monthNumber,
        ]);
        $opening = $openingQuery->fetch(PDO::FETCH_ASSOC);
        $balance = $opening ? (float) $opening['beginning_balance'] : 0.0;
        $balanceStart = $opening
            ? sprintf('%04d-%02d-01', (int) $opening['year'], (int) $opening['month'])
            : '1000-01-01';
        $balanceStartByLot[$lotId] = $balanceStart;
        $timelineQuery->execute(['lot_id' => $lotId, 'start_date' => $balanceStart, 'end_date' => $date]);
        foreach ($timelineQuery->fetchAll(PDO::FETCH_ASSOC) as $movement) {
            $balance += in_array($movement['movement_type'], ['in', 'adjustment_in'], true)
                ? (float) $movement['quantity']
                : -((float) $movement['quantity']);
        }
        $availableByLot[$lotId] = $balance;
    }

    $existingQuery = $connection->prepare(
        'SELECT m.movement_id, m.lot_id, m.quantity, m.reference, m.counterparty,
                m.remarks, m.days_to_consume, m.reverses_movement_id,
                EXISTS(SELECT 1 FROM stock_movements reversal
                       WHERE reversal.reverses_movement_id = m.movement_id) AS has_reversal
         FROM stock_movements m
         JOIN item_lots l ON l.lot_id = m.lot_id
         WHERE l.item_id = :item_id AND m.movement_type = \'out\'
           AND m.movement_date = :movement_date AND m.voided_at IS NULL
         ORDER BY m.movement_id FOR UPDATE'
    );
    $existingQuery->execute(['item_id' => $itemId, 'movement_date' => $date]);
    $existing = $existingQuery->fetchAll(PDO::FETCH_ASSOC);
    $dailyMovements = array_values(array_filter($existing, static fn(array $movement): bool =>
        trim((string) ($movement['reference'] ?? '')) === 'Daily consumption'
        || trim((string) ($movement['days_to_consume'] ?? '')) === $legacyDailyConsumptionMarker
        || trim((string) ($movement['remarks'] ?? '')) === 'Entered directly in inventory table'
    ));
    $otherMovements = array_values(array_filter($existing, static fn(array $movement): bool =>
        trim((string) ($movement['reference'] ?? '')) !== 'Daily consumption'
        && trim((string) ($movement['days_to_consume'] ?? '')) !== $legacyDailyConsumptionMarker
        && trim((string) ($movement['remarks'] ?? '')) !== 'Entered directly in inventory table'
    ));
    foreach ($dailyMovements as $movement) {
        if ($movement['reverses_movement_id'] !== null || (int) $movement['has_reversal'] === 1) {
            $connection->rollBack();
            api_json(409, ['error' => 'This day has a reversed stock movement. Edit it in Stock Movements first.']);
        }
    }
    $otherQuantity = array_sum(array_map(static fn(array $row): float => (float) $row['quantity'], $otherMovements));
    if ($quantity + 0.0005 < $otherQuantity) {
        $connection->rollBack();
        api_json(409, ['error' => 'The requested daily total cannot be less than other stock-outs already recorded for this date.']);
    }
    $targetDailyQuantity = max(0.0, round($quantity - $otherQuantity, 3));
    $dailyQuantityByLot = [];
    foreach ($dailyMovements as $movement) {
        $lotId = (int) $movement['lot_id'];
        $dailyQuantityByLot[$lotId] = ($dailyQuantityByLot[$lotId] ?? 0.0) + (float) $movement['quantity'];
    }
    $availableBeforeDailyByLot = $availableByLot;
    foreach ($dailyQuantityByLot as $lotId => $oldQuantity) {
        $availableBeforeDailyByLot[$lotId] = ($availableBeforeDailyByLot[$lotId] ?? 0.0) + $oldQuantity;
    }
    $remainingToAllocate = $targetDailyQuantity;
    $targetByLot = [];
    foreach ($lots as $lot) {
        if ($remainingToAllocate <= 0.0005) break;
        $lotId = (int) $lot['lot_id'];
        $available = max(0.0, (float) ($availableBeforeDailyByLot[$lotId] ?? 0.0));
        if ($available <= 0.0005) continue;
        $allocated = min($available, $remainingToAllocate);
        $targetByLot[$lotId] = round($allocated, 3);
        $remainingToAllocate = round($remainingToAllocate - $allocated, 3);
    }
    if ($remainingToAllocate > 0.0005) {
        $connection->rollBack();
        api_json(409, ['error' => 'Not enough stock to save that daily consumption.']);
    }
    $balanceDeltas = [];

    $audit = $connection->prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, before_data, after_data)
         VALUES (:user_id, :action, \'stock_movement\', :entity_id, :before_data, :after_data)'
    );
    $updateMovement = $connection->prepare(
        'UPDATE stock_movements SET quantity = :quantity, reference = \'Daily consumption\',
             remarks = NULL,
             days_to_consume = CASE WHEN days_to_consume = :legacy_marker THEN NULL ELSE days_to_consume END
         WHERE movement_id = :movement_id'
    );
    $voidMovement = $connection->prepare(
        'UPDATE stock_movements SET voided_at = NOW(), voided_by = :user_id,
             void_reason = :reason WHERE movement_id = :movement_id AND voided_at IS NULL'
    );

    $dailyByLot = [];
    foreach ($dailyMovements as $movement) $dailyByLot[(int) $movement['lot_id']][] = $movement;
    $insertMovement = $connection->prepare(
        'INSERT INTO stock_movements
           (lot_id, movement_type, movement_date, quantity, counterparty, reference,
            remarks, recorded_by)
         VALUES (:lot_id, \'out\', :movement_date, :quantity, NULL, \'Daily consumption\',
                 NULL, :recorded_by)'
    );
    $allAffectedLotIds = array_unique(array_merge(array_keys($dailyByLot), array_keys($targetByLot)));
    foreach ($allAffectedLotIds as $lotIdValue) {
        $lotId = (int) $lotIdValue;
        $oldRows = $dailyByLot[$lotId] ?? [];
        $target = (float) ($targetByLot[$lotId] ?? 0.0);
        $keeper = array_shift($oldRows);
        $keptQuantity = min($target, (float) ($availableBeforeDailyByLot[$lotId] ?? 0.0));
        if ($keeper && $keptQuantity > 0.0005) {
            $oldQuantity = (float) $keeper['quantity'];
            $updateMovement->execute([
                'quantity' => $keptQuantity, 'legacy_marker' => $legacyDailyConsumptionMarker,
                'movement_id' => (int) $keeper['movement_id'],
            ]);
            $audit->execute([
                'user_id' => $user['id'], 'action' => 'daily_consumption.updated',
                'entity_id' => (int) $keeper['movement_id'],
                'before_data' => json_encode(['quantity' => $oldQuantity, 'date' => $date], JSON_THROW_ON_ERROR),
                'after_data' => json_encode(['quantity' => $keptQuantity, 'date' => $date], JSON_THROW_ON_ERROR),
            ]);
        } elseif ($keeper) {
            $voidMovement->execute([
                'user_id' => $user['id'], 'reason' => 'Cleared or consolidated in daily consumption cell',
                'movement_id' => (int) $keeper['movement_id'],
            ]);
            $audit->execute([
                'user_id' => $user['id'], 'action' => 'daily_consumption.updated',
                'entity_id' => (int) $keeper['movement_id'],
                'before_data' => json_encode(['quantity' => (float) $keeper['quantity'], 'date' => $date], JSON_THROW_ON_ERROR),
                'after_data' => json_encode(['quantity' => 0, 'date' => $date, 'voided' => true], JSON_THROW_ON_ERROR),
            ]);
        } elseif ($target > 0.0005) {
            $insertMovement->execute([
                'lot_id' => $lotId, 'movement_date' => $date, 'quantity' => $target,
                'recorded_by' => $user['id'],
            ]);
            $movementId = (int) $connection->lastInsertId();
            $audit->execute([
                'user_id' => $user['id'], 'action' => 'daily_consumption.created',
                'entity_id' => $movementId, 'before_data' => null,
                'after_data' => json_encode([
                    'itemId' => $itemId, 'lotId' => $lotId, 'date' => $date, 'quantity' => $target,
                ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            ]);
        }

        foreach ($oldRows as $duplicate) {
            $voidMovement->execute([
                'user_id' => $user['id'], 'reason' => 'Consolidated in daily consumption cell',
                'movement_id' => (int) $duplicate['movement_id'],
            ]);
            $audit->execute([
                'user_id' => $user['id'], 'action' => 'daily_consumption.consolidated',
                'entity_id' => (int) $duplicate['movement_id'],
                'before_data' => json_encode(['quantity' => (float) $duplicate['quantity'], 'date' => $date], JSON_THROW_ON_ERROR),
                'after_data' => json_encode(['voided' => true, 'date' => $date], JSON_THROW_ON_ERROR),
            ]);
        }

        $oldTotal = (float) ($dailyQuantityByLot[$lotId] ?? 0.0);
        $newTotal = $target;
        $balanceDeltas[$lotId] = $oldTotal - $newTotal;
    }

    foreach ($balanceDeltas as $lotId => $balanceDelta) {
        carry_forward_lot_balances($connection, (int) $lotId, $year, $monthNumber, (float) $balanceDelta);
    }

    foreach (array_keys($balanceDeltas) as $lotId) {
        $timelineQuery->execute([
            'lot_id' => $lotId, 'start_date' => $balanceStartByLot[$lotId] ?? '1000-01-01',
            'end_date' => '9999-12-31',
        ]);
        $openingQuery->execute([
            'lot_id' => $lotId, 'year' => $year, 'same_year' => $year, 'month' => $monthNumber,
        ]);
        $opening = $openingQuery->fetch(PDO::FETCH_ASSOC);
        $balance = $opening ? (float) $opening['beginning_balance'] : 0.0;
        $balanceStart = $opening
            ? sprintf('%04d-%02d-01', (int) $opening['year'], (int) $opening['month'])
            : '1000-01-01';
        $timelineQuery->execute(['lot_id' => $lotId, 'start_date' => $balanceStart, 'end_date' => '9999-12-31']);
        foreach ($timelineQuery->fetchAll(PDO::FETCH_ASSOC) as $movement) {
            $balance += in_array($movement['movement_type'], ['in', 'adjustment_in'], true)
                ? (float) $movement['quantity']
                : -((float) $movement['quantity']);
            if ($balance < -0.0005) {
                $connection->rollBack();
                api_json(409, ['error' => 'This edit would make the stock balance negative later in the ledger.']);
            }
        }
    }

    $connection->commit();
} catch (Throwable $error) {
    if ($connection->inTransaction()) $connection->rollBack();
    error_log('Daily consumption cell save failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not save daily consumption. Refresh and try again.']);
}

api_json(200, ['saved' => true, 'section' => $sectionKey, 'itemId' => $itemId, 'date' => $date, 'quantity' => $quantity]);
