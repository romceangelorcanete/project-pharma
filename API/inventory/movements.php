<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';
require_once __DIR__ . '/carry-forward.php';

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
if (!in_array($method, ['GET', 'POST'], true)) {
    header('Allow: GET, POST');
    api_json(405, ['error' => 'Method not allowed.']);
}

$user = api_require_roles(['admin', 'pharmacist']);
$sections = ['regular' => 'Regular', 'donation' => 'Donation', 'mhmap' => 'MHMAP'];

if ($method === 'GET') {
    $sectionKey = strtolower(trim((string) ($_GET['section'] ?? '')));
    $month = trim((string) ($_GET['month'] ?? ''));
    if (!isset($sections[$sectionKey]) || !preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $month)) {
        api_json(400, ['error' => 'Provide a valid section and month (YYYY-MM).']);
    }
    $startDate = $month . '-01';
    $endDate = (new DateTimeImmutable($startDate))->modify('+1 month')->format('Y-m-d');
    try {
        $query = api_db()->prepare(
            'SELECT m.movement_id, s.name AS section, m.movement_type,
                    m.movement_date, m.quantity, i.item_name,
                    l.lot_number, m.counterparty, m.reference, m.remarks,
                    m.days_to_consume, u.username, m.created_at
             FROM stock_movements m
             JOIN item_lots l ON l.lot_id = m.lot_id
             JOIN items i ON i.item_id = l.item_id
             JOIN stock_types s ON s.stock_type_id = i.stock_type_id
             JOIN users u ON u.user_id = m.recorded_by
             WHERE s.name = :section
               AND m.movement_date >= :start_date
               AND m.movement_date < :end_date
               AND m.voided_at IS NULL
             ORDER BY m.movement_date DESC, m.movement_id DESC'
        );
        $query->execute([
            'section' => $sections[$sectionKey],
            'start_date' => $startDate,
            'end_date' => $endDate,
        ]);
        $rows = array_map(static function (array $row): array {
            $type = str_ends_with($row['movement_type'], '_in') || $row['movement_type'] === 'in' ? 'in' : 'out';
            $party = trim((string) ($row['counterparty'] ?? ''));
            $reference = (string) ($row['reference'] ?? '');
            if ($type === 'in' && $party === '' && trim($reference) !== '') {
                // Legacy Stock Card receipts put the supplier in Reference.
                $party = $reference;
                $reference = '';
            }
            return [
                'id' => (int) $row['movement_id'],
                'section' => strtolower($row['section']),
                'type' => $type,
                'date' => $row['movement_date'],
                'quantity' => (float) $row['quantity'],
                'itemName' => $row['item_name'],
                'lot' => $row['lot_number'],
                'party' => $party,
                'reference' => $type === 'out' && trim($reference) === 'Daily consumption'
                    ? ''
                    : $reference,
                'remarks' => trim((string) ($row['remarks'] ?? '')) === 'Entered directly in inventory table'
                    ? ''
                    : ($row['remarks'] ?? ''),
                'daysToConsume' => trim((string) ($row['days_to_consume'] ?? '')) === '__daily_consumption_cell__'
                    ? ''
                    : ($row['days_to_consume'] ?? ''),
                'recordedBy' => $row['username'],
                'createdAt' => $row['created_at'],
            ];
        }, $query->fetchAll());
    } catch (PDOException $error) {
        error_log('Inventory movements read failed: ' . $error->getMessage());
        api_json(500, ['error' => 'Could not load stock movements.']);
    }

    api_json(200, ['section' => $sectionKey, 'month' => $month, 'rows' => $rows]);
}

api_require_csrf();
$body = api_json_body();
$sectionKey = strtolower(trim(is_string($body['section'] ?? null) ? $body['section'] : ''));
$lotId = filter_var($body['lotId'] ?? null, FILTER_VALIDATE_INT);
$type = strtolower(trim(is_string($body['type'] ?? null) ? $body['type'] : ''));
$date = trim(is_string($body['date'] ?? null) ? $body['date'] : '');
$quantity = $body['quantity'] ?? null;
$party = trim(is_string($body['party'] ?? null) ? $body['party'] : '');
$reference = trim(is_string($body['reference'] ?? null) ? $body['reference'] : '');
$remarks = trim(is_string($body['remarks'] ?? null) ? $body['remarks'] : '');
$daysToConsume = trim(is_string($body['daysToConsume'] ?? null) ? $body['daysToConsume'] : '');

if (!isset($sections[$sectionKey]) || $lotId === false || $lotId < 1) {
    api_json(422, ['error' => 'Choose a valid inventory section and item lot.']);
}
if (!in_array($type, ['in', 'out'], true)) {
    api_json(422, ['error' => 'Movement type must be in or out.']);
}
if (!preg_match('/^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/', $date) || !checkdate((int) substr($date, 5, 2), (int) substr($date, 8, 2), (int) substr($date, 0, 4))) {
    api_json(422, ['error' => 'Enter a valid movement date.']);
}
if (!is_numeric($quantity) || !is_finite((float) $quantity) || (float) $quantity <= 0 || (float) $quantity > 99999999999.999) {
    api_json(422, ['error' => 'Quantity must be greater than zero.']);
}
if ($party === '' || mb_strlen($party) > 150 || mb_strlen($reference) > 100 || mb_strlen($daysToConsume) > 50) {
    api_json(422, ['error' => 'Supplier/office is required; fields exceed the allowed length.']);
}
if (mb_strlen($remarks) > 5000) {
    api_json(422, ['error' => 'Remarks cannot exceed 5,000 characters.']);
}

$period = substr($date, 0, 7);
$year = (int) substr($date, 0, 4);
$month = (int) substr($date, 5, 2);
$connection = api_db();
try {
    $connection->beginTransaction();
    $lotQuery = $connection->prepare(
        'SELECT l.lot_id, i.item_name, s.name AS section
         FROM item_lots l
         JOIN items i ON i.item_id = l.item_id
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE l.lot_id = :lot_id AND l.is_active = 1 AND i.is_active = 1
         FOR UPDATE'
    );
    $lotQuery->execute(['lot_id' => $lotId]);
    $lot = $lotQuery->fetch();
    if (!$lot || $lot['section'] !== $sections[$sectionKey]) {
        $connection->rollBack();
        api_json(404, ['error' => 'The selected item lot was not found in that section.']);
    }

    // Use the newest saved monthly opening balance up to this movement's
    // month. If the current month has no snapshot yet, carry forward the
    // previous month's opening balance and movements since that snapshot.
    $balanceQuery = $connection->prepare(
        'SELECT year, month, beginning_balance FROM monthly_balances
         WHERE lot_id = :lot_id
           AND (year < :year OR (year = :same_year AND month <= :month))
         ORDER BY year DESC, month DESC LIMIT 1'
    );
    $balanceQuery->execute([
        'lot_id' => $lotId,
        'year' => $year,
        'same_year' => $year,
        'month' => $month,
    ]);
    $snapshot = $balanceQuery->fetch();
    $balance = $snapshot ? (float) $snapshot['beginning_balance'] : 0.0;
    $balanceStart = $snapshot
        ? sprintf('%04d-%02d-01', (int) $snapshot['year'], (int) $snapshot['month'])
        : '1000-01-01';
    $movementTotals = $connection->prepare(
        'SELECT COALESCE(SUM(CASE WHEN movement_type IN (\'in\', \'adjustment_in\') THEN quantity
                                  WHEN movement_type IN (\'out\', \'adjustment_out\') THEN -quantity
                                  ELSE 0 END), 0)
         FROM stock_movements
         WHERE lot_id = :lot_id AND movement_date >= :start_date
           AND movement_date <= :movement_date AND voided_at IS NULL'
    );
    $movementTotals->execute([
        'lot_id' => $lotId,
        'start_date' => $balanceStart,
        'movement_date' => $date,
    ]);
    $balance += (float) $movementTotals->fetchColumn();
    if ($type === 'out' && $balance < (float) $quantity) {
        $connection->rollBack();
        api_json(409, ['error' => 'Not enough stock for this stock out.']);
    }

    $insert = $connection->prepare(
        'INSERT INTO stock_movements
           (lot_id, movement_type, movement_date, quantity, counterparty,
            reference, remarks, days_to_consume, recorded_by)
         VALUES (:lot_id, :movement_type, :movement_date, :quantity,
            :counterparty, :reference, :remarks, :days_to_consume, :recorded_by)'
    );
    $insert->execute([
        'lot_id' => $lotId,
        'movement_type' => $type,
        'movement_date' => $date,
        'quantity' => (float) $quantity,
        'counterparty' => $party,
        'reference' => $reference === '' ? null : $reference,
        'remarks' => $remarks === '' ? null : $remarks,
        'days_to_consume' => $daysToConsume === '' ? null : $daysToConsume,
        'recorded_by' => $user['id'],
    ]);
    $movementId = (int) $connection->lastInsertId();

    // A backdated movement must not make an already-recorded later balance
    // negative. Check the full ledger from the opening snapshot through the
    // latest movement, in date and entry order, before committing the out.
    if ($type === 'out') {
        $timelineQuery = $connection->prepare(
            'SELECT movement_type, movement_date, quantity FROM stock_movements
             WHERE lot_id = :lot_id AND movement_date >= :start_date AND voided_at IS NULL
             ORDER BY movement_date, movement_id'
        );
        $timelineQuery->execute(['lot_id' => $lotId, 'start_date' => $balanceStart]);
        $timelineBalance = $snapshot ? (float) $snapshot['beginning_balance'] : 0.0;
        foreach ($timelineQuery->fetchAll() as $timelineEntry) {
            $timelineBalance += in_array($timelineEntry['movement_type'], ['in', 'adjustment_in'], true)
                ? (float) $timelineEntry['quantity'] : -(float) $timelineEntry['quantity'];
            if ($timelineBalance < -0.0005) {
                $connection->rollBack();
                api_json(409, [
                    'error' => 'This stock out would make the balance negative on '
                        . $timelineEntry['movement_date'] . '. Check later-dated movements.',
                ]);
            }
        }
    }

    $audit = $connection->prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, after_data)
         VALUES (:user_id, :action, :entity_type, :entity_id, :after_data)'
    );
    $audit->execute([
        'user_id' => $user['id'],
        'action' => 'stock.' . $type,
        'entity_type' => 'stock_movement',
        'entity_id' => $movementId,
        'after_data' => json_encode([
            'lotId' => $lotId,
            'itemName' => $lot['item_name'],
            'section' => $sectionKey,
            'date' => $date,
            'quantity' => (float) $quantity,
            'party' => $party,
        ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
    ]);
    $balanceDelta = $type === 'in' ? (float) $quantity : -(float) $quantity;
    carry_forward_lot_balances($connection, $lotId, $year, $month, $balanceDelta);
    $connection->commit();
} catch (PDOException $error) {
    if ($connection->inTransaction()) {
        $connection->rollBack();
    }
    error_log('Inventory movement save failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not save this stock movement.']);
}

api_json(201, [
    'movement' => [
        'id' => $movementId,
        'section' => $sectionKey,
        'type' => $type,
        'itemName' => $lot['item_name'],
        'date' => $date,
        'quantity' => (float) $quantity,
        'party' => $party,
        'reference' => $reference,
        'remarks' => $remarks,
        'daysToConsume' => $daysToConsume,
        'recordedBy' => $user['username'],
    ],
]);
