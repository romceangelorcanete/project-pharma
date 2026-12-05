<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';
require_once __DIR__ . '/carry-forward.php';
api_require_method('POST');
$user = api_require_roles(['admin', 'pharmacist']);
api_require_csrf();
$body = api_json_body();
$sections = ['regular' => 'Regular', 'donation' => 'Donation', 'mhmap' => 'MHMAP'];
$sectionKey = strtolower(trim(is_string($body['section'] ?? null) ? $body['section'] : ''));
$itemId = filter_var($body['itemId'] ?? null, FILTER_VALIDATE_INT);
$lotId = filter_var($body['lotId'] ?? null, FILTER_VALIDATE_INT);
$month = trim(is_string($body['month'] ?? null) ? $body['month'] : '');
$beginning = $body['beginningBalance'] ?? null;
$entries = $body['entries'] ?? null;
$knownIds = $body['knownMovementIds'] ?? [];
$itemData = $body['item'] ?? null;
$additionalLots = $body['additionalLots'] ?? [];
$removedLotIdsInput = $body['removedLotIds'] ?? [];
$removedLotIds = [];
if (!is_array($removedLotIdsInput) || count($removedLotIdsInput) > 100) {
    api_json(422, ['error' => 'Provide no more than 100 lots to remove.']);
}
foreach ($removedLotIdsInput as $removedLotIdInput) {
    $removedLotId = filter_var($removedLotIdInput, FILTER_VALIDATE_INT);
    if ($removedLotId === false || $removedLotId === null || $removedLotId < 1) {
        api_json(422, ['error' => 'A lot selected for removal is invalid.']);
    }
    $removedLotIds[] = $removedLotId;
}
$removedLotIds = array_values(array_unique($removedLotIds));
if (!is_array($additionalLots) || count($additionalLots) > 100) {
    api_json(422, ['error' => 'Provide no more than 100 additional lots.']);
}
$normalizedAdditionalLots = [];
foreach ($additionalLots as $additionalLot) {
    if (!is_array($additionalLot)) api_json(422, ['error' => 'Each additional lot must be an object.']);
    $additionalLotId = filter_var($additionalLot['lotId'] ?? null, FILTER_VALIDATE_INT);
    $additionalLotId = ($additionalLotId === false || $additionalLotId === null || $additionalLotId < 1) ? null : $additionalLotId;
    $number = trim(is_string($additionalLot['lotNumber'] ?? null) ? $additionalLot['lotNumber'] : '');
    $expiry = trim(is_string($additionalLot['expiryDate'] ?? null) ? $additionalLot['expiryDate'] : '');
    if (mb_strlen($number) > 100) api_json(422, ['error' => 'Lot number must be 100 characters or fewer.']);
    if ($expiry !== '' && (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $expiry) || !checkdate((int) substr($expiry, 5, 2), (int) substr($expiry, 8, 2), (int) substr($expiry, 0, 4)))) {
        api_json(422, ['error' => 'Expiry date must be a valid date in YYYY-MM-DD format.']);
    }
    if ($number !== '' || $expiry !== '') $normalizedAdditionalLots[] = ['lotId' => $additionalLotId, 'number' => $number, 'expiry' => $expiry];
}

if (!isset($sections[$sectionKey]) || $itemId === false || $itemId < 1 || $lotId === false || $lotId < 1) {
    api_json(422, ['error' => 'A saved item and lot are required for this Stock Card.']);
}
if (!preg_match('/^(\d{4})-(0[1-9]|1[0-2])$/', $month, $monthParts)) {
    api_json(422, ['error' => 'Month must use YYYY-MM format.']);
}
if (!is_numeric($beginning) || !is_finite((float) $beginning) || (float) $beginning < 0 || !is_array($entries) || count($entries) > 1000 || !is_array($knownIds)) {
    api_json(422, ['error' => 'Check the Stock Card beginning balance and entries.']);
}
if ($itemData !== null && !is_array($itemData)) {
    api_json(422, ['error' => 'The item details are invalid.']);
}
$itemMetadata = null;
if (is_array($itemData)) {
    $itemMetadata = [
        'name' => trim(is_string($itemData['name'] ?? null) ? $itemData['name'] : ''),
        'unit' => trim(is_string($itemData['unit'] ?? null) ? $itemData['unit'] : ''),
        'hasCategory' => array_key_exists('category', $itemData),
        'category' => trim(is_string($itemData['category'] ?? null) ? $itemData['category'] : ''),
        'hasOtherCategory' => array_key_exists('otherCategory', $itemData),
        'otherCategory' => trim(is_string($itemData['otherCategory'] ?? null) ? $itemData['otherCategory'] : ''),
        'hasUnitPrice' => array_key_exists('unitPrice', $itemData),
        'unitPrice' => $itemData['unitPrice'] ?? null,
        'hasDpriPrice' => array_key_exists('dpriPrice', $itemData),
        'dpriPrice' => $itemData['dpriPrice'] ?? null,
        'lotNumber' => trim(is_string($itemData['lotNumber'] ?? null) ? $itemData['lotNumber'] : ''),
        'expiryDate' => trim(is_string($itemData['expiryDate'] ?? null) ? $itemData['expiryDate'] : ''),
    ];
    if ($itemMetadata['name'] === '' || mb_strlen($itemMetadata['name']) > 255
        || mb_strlen($itemMetadata['unit']) > 50 || mb_strlen($itemMetadata['category']) > 100
        || mb_strlen($itemMetadata['otherCategory']) > 100 || mb_strlen($itemMetadata['lotNumber']) > 100
        || ($itemMetadata['hasUnitPrice'] && (!is_numeric($itemMetadata['unitPrice']) || !is_finite((float) $itemMetadata['unitPrice']) || (float) $itemMetadata['unitPrice'] < 0))
        || ($itemMetadata['hasDpriPrice'] && (!is_numeric($itemMetadata['dpriPrice']) || !is_finite((float) $itemMetadata['dpriPrice']) || (float) $itemMetadata['dpriPrice'] < 0))) {
        api_json(422, ['error' => 'Check the item details and their maximum lengths.']);
    }
    if ($itemMetadata['expiryDate'] !== '' && (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $itemMetadata['expiryDate'])
        || !checkdate((int) substr($itemMetadata['expiryDate'], 5, 2), (int) substr($itemMetadata['expiryDate'], 8, 2), (int) substr($itemMetadata['expiryDate'], 0, 4)))) {
        api_json(422, ['error' => 'Expiry date must be a valid date in YYYY-MM-DD format.']);
    }
}

$startDate = $month . '-01';
$endDate = (new DateTimeImmutable($startDate))->modify('+1 month')->format('Y-m-d');
$year = (int) $monthParts[1];
$monthNumber = (int) $monthParts[2];
$normalized = [];
$submittedIds = [];
foreach ($entries as $entry) {
    if (!is_array($entry)) api_json(422, ['error' => 'A Stock Card row is invalid.']);
    $date = trim(is_string($entry['date'] ?? null) ? $entry['date'] : '');
    $receipt = $entry['receipt'] ?? 0;
    $issue = $entry['issue'] ?? 0;
    $id = filter_var($entry['movementId'] ?? null, FILTER_VALIDATE_INT);
    $id = ($id === false || $id === null || $id < 1) ? null : $id;
    $reference = trim(is_string($entry['reference'] ?? null) ? $entry['reference'] : '');
    $party = trim(is_string($entry['party'] ?? null) ? $entry['party'] : '');
    $office = trim(is_string($entry['office'] ?? null) ? $entry['office'] : '');
    $remarks = trim(is_string($entry['remarks'] ?? null) ? $entry['remarks'] : '');
    $days = trim(is_string($entry['days'] ?? null) ? $entry['days'] : '');
    if ((!is_numeric($receipt) || !is_finite((float) $receipt) || (float) $receipt < 0)
        || (!is_numeric($issue) || !is_finite((float) $issue) || (float) $issue < 0)
        || mb_strlen($reference) > 100 || mb_strlen($party) > 150 || mb_strlen($office) > 150
        || mb_strlen($remarks) > 5000 || mb_strlen($days) > 50) {
        api_json(422, ['error' => 'A Stock Card row has invalid quantities or text that is too long.']);
    }
    $receipt = (float) $receipt;
    $issue = (float) $issue;
    if ($receipt > 0 && $issue > 0) api_json(422, ['error' => 'A row cannot contain both a receipt and an issuance.']);
    if ($receipt > 0 && $party === '' && $reference !== '') {
        $party = $reference;
        $reference = '';
    }
    if ($receipt === 0.0 && $issue === 0.0) continue;
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)
        || substr($date, 0, 7) !== $month
        || !checkdate((int) substr($date, 5, 2), (int) substr($date, 8, 2), (int) substr($date, 0, 4))) {
        api_json(422, ['error' => 'Every Stock Card transaction needs a valid date in the selected month.']);
    }
    if ($id !== null) {
        if (isset($submittedIds[$id])) api_json(422, ['error' => 'A movement appears more than once on the Stock Card.']);
        $submittedIds[$id] = true;
    }
    $normalized[] = [
        'movementId' => $id,
        'date' => $date,
        'type' => $receipt > 0 ? 'in' : 'out',
        'quantity' => $receipt > 0 ? $receipt : $issue,
        'counterparty' => $receipt > 0 ? $party : ($office !== '' ? $office : $party),
        'reference' => $reference,
        'remarks' => $remarks,
        'days' => $days,
    ];
}

$known = [];
foreach ($knownIds as $knownId) {
    $validId = filter_var($knownId, FILTER_VALIDATE_INT);
    if ($validId === false || $validId < 1) api_json(422, ['error' => 'The Stock Card contains an invalid saved movement.']);
    $known[$validId] = true;
}
foreach ($submittedIds as $id => $_) {
    if (!isset($known[$id])) api_json(422, ['error' => 'Refresh the Stock Card before saving newer movement changes.']);
}

$connection = api_db();
try {
    $connection->beginTransaction();
    $lotQuery = $connection->prepare(
        'SELECT l.lot_id, i.item_id, s.stock_type_id, s.name AS section
         FROM item_lots l JOIN items i ON i.item_id = l.item_id
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE l.lot_id = :lot_id AND i.item_id = :item_id
           AND l.is_active = 1 AND i.is_active = 1 FOR UPDATE'
    );
    $lotQuery->execute(['lot_id' => $lotId, 'item_id' => $itemId]);
    $lot = $lotQuery->fetch();
    if (!$lot || $lot['section'] !== $sections[$sectionKey]) {
        $connection->rollBack();
        api_json(404, ['error' => 'The item lot was not found in that section.']);
    }

    if ($removedLotIds) {
        $activeLotIdsQuery = $connection->prepare(
            'SELECT lot_id FROM item_lots WHERE item_id = :item_id AND is_active = 1 FOR UPDATE'
        );
        $activeLotIdsQuery->execute(['item_id' => $itemId]);
        $remainingSavedLots = array_filter(
            array_map('intval', $activeLotIdsQuery->fetchAll(PDO::FETCH_COLUMN)),
            static fn (int $activeLotId): bool => !in_array($activeLotId, $removedLotIds, true)
        );
        $hasNewLot = count(array_filter($normalizedAdditionalLots, static fn (array $entry): bool => $entry['lotId'] === null)) > 0;
        if (!$remainingSavedLots && !$hasNewLot) {
            $connection->rollBack();
            api_json(409, ['error' => 'Keep at least one lot for this item. Add a replacement lot before removing the rest.']);
        }
        $removedLotQuery = $connection->prepare(
            'SELECT lot_id, lot_number FROM item_lots
             WHERE lot_id = :lot_id AND item_id = :item_id AND is_active = 1 FOR UPDATE'
        );
        $usageQuery = $connection->prepare(
            'SELECT
                (SELECT COUNT(*) FROM stock_movements
                 WHERE lot_id = :movement_lot_id AND voided_at IS NULL) AS active_movements,
                (SELECT COUNT(*) FROM monthly_balances
                 WHERE lot_id = :balance_lot_id AND ABS(beginning_balance) > 0.0005) AS nonzero_balances'
        );
        $deactivateLot = $connection->prepare(
            'UPDATE item_lots SET is_active = 0
             WHERE lot_id = :lot_id AND item_id = :item_id AND is_active = 1'
        );
        foreach ($removedLotIds as $removedLotId) {
            $removedLotQuery->execute(['lot_id' => $removedLotId, 'item_id' => $itemId]);
            $removedLot = $removedLotQuery->fetch();
            if (!$removedLot) {
                $connection->rollBack();
                api_json(409, ['error' => 'A lot selected for removal is no longer active. Refresh the inventory and try again.']);
            }
            $usageQuery->execute([
                'movement_lot_id' => $removedLotId,
                'balance_lot_id' => $removedLotId,
            ]);
            $usage = $usageQuery->fetch();
            if ((int) $usage['active_movements'] > 0 || (int) $usage['nonzero_balances'] > 0) {
                $connection->rollBack();
                api_json(409, ['error' => 'Lot ' . ($removedLot['lot_number'] ?: $removedLotId) . ' has stock or movement history and cannot be removed. Keep it and edit its details instead.']);
            }
            $deactivateLot->execute(['lot_id' => $removedLotId, 'item_id' => $itemId]);
        }
    }

    if ($normalizedAdditionalLots) {
        $findLot = $connection->prepare(
            'SELECT lot_id FROM item_lots WHERE item_id = :item_id
             AND lot_number <=> :lot_number AND expiry_date <=> :expiry_date
             AND is_active = 1 LIMIT 1'
        );
        $insertLot = $connection->prepare(
            'INSERT INTO item_lots (item_id, lot_number, expiry_date, created_by)
             VALUES (:item_id, :lot_number, :expiry_date, :created_by)'
        );
        $insertBalance = $connection->prepare(
            'INSERT INTO monthly_balances (lot_id, year, month, beginning_balance, recorded_by)
             VALUES (:lot_id, :year, :month, 0, :recorded_by)'
        );
        $updateExistingLot = $connection->prepare(
            'UPDATE item_lots SET lot_number = :lot_number, expiry_date = :expiry_date
             WHERE lot_id = :lot_id AND item_id = :item_id AND is_active = 1'
        );
        foreach ($normalizedAdditionalLots as $additionalLot) {
            $bindings = [
                'item_id' => $itemId,
                'lot_number' => $additionalLot['number'] === '' ? null : $additionalLot['number'],
                'expiry_date' => $additionalLot['expiry'] === '' ? null : $additionalLot['expiry'],
            ];
            if ($additionalLot['lotId'] !== null) {
                $existingLot = $connection->prepare(
                    'SELECT lot_id FROM item_lots WHERE lot_id = :lot_id AND item_id = :item_id AND is_active = 1 FOR UPDATE'
                );
                $existingLot->execute(['lot_id' => $additionalLot['lotId'], 'item_id' => $itemId]);
                if ($existingLot->fetchColumn() === false) {
                    $connection->rollBack();
                    api_json(409, ['error' => 'One of the item lots changed. Refresh the inventory and try again.']);
                }
                $updateExistingLot->execute($bindings + ['lot_id' => $additionalLot['lotId']]);
                continue;
            }
            $findLot->execute($bindings);
            if ($findLot->fetchColumn() !== false) continue;
            $insertLot->execute($bindings + ['created_by' => $user['id']]);
            $insertBalance->execute([
                'lot_id' => (int) $connection->lastInsertId(),
                'year' => $year,
                'month' => $monthNumber,
                'recorded_by' => $user['id'],
            ]);
        }
    }

    if ($itemMetadata !== null) {
        $categoryId = null;
        if ($itemMetadata['hasCategory'] && $itemMetadata['category'] !== '') {
            $categoryQuery = $connection->prepare(
                'INSERT INTO categories (stock_type_id, name, created_by)
                 VALUES (:stock_type_id, :name, :created_by)
                 ON DUPLICATE KEY UPDATE category_id = LAST_INSERT_ID(category_id)'
            );
            $categoryQuery->execute([
                'stock_type_id' => (int) $lot['stock_type_id'],
                'name' => $itemMetadata['category'],
                'created_by' => $user['id'],
            ]);
            $categoryId = (int) $connection->lastInsertId();
        }
        $itemUpdateSql = 'UPDATE items SET item_name = :item_name, unit_of_measure = :unit, updated_by = :updated_by';
        $itemUpdateBindings = [
            'item_name' => $itemMetadata['name'],
            'unit' => $itemMetadata['unit'],
            'updated_by' => $user['id'],
            'item_id' => $itemId,
        ];
        if ($itemMetadata['hasUnitPrice']) {
            $itemUpdateSql .= ', unit_price = :unit_price';
            $itemUpdateBindings['unit_price'] = (float) $itemMetadata['unitPrice'];
        }
        if ($itemMetadata['hasDpriPrice']) {
            $itemUpdateSql .= ', dpri_price = :dpri_price';
            $itemUpdateBindings['dpri_price'] = (float) $itemMetadata['dpriPrice'];
        }
        if ($itemMetadata['hasCategory']) {
            $itemUpdateSql .= ', category_id = :category_id';
            $itemUpdateBindings['category_id'] = $categoryId;
        }
        if ($itemMetadata['hasOtherCategory']) {
            $itemUpdateSql .= ', other_category = :other_category';
            $itemUpdateBindings['other_category'] = $itemMetadata['otherCategory'] === '' ? null : $itemMetadata['otherCategory'];
        }
        $itemUpdateSql .= ' WHERE item_id = :item_id';
        $connection->prepare($itemUpdateSql)->execute($itemUpdateBindings);
        $updateLot = $connection->prepare(
            'UPDATE item_lots SET lot_number = :lot_number, expiry_date = :expiry_date
             WHERE lot_id = :lot_id'
        );
        $updateLot->execute([
            'lot_number' => $itemMetadata['lotNumber'] === '' ? null : $itemMetadata['lotNumber'],
            'expiry_date' => $itemMetadata['expiryDate'] === '' ? null : $itemMetadata['expiryDate'],
            'lot_id' => $lotId,
        ]);
        $itemAudit = $connection->prepare(
            'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, after_data)
             VALUES (:user_id, \'item.updated\', \'item\', :item_id, :after_data)'
        );
        $itemAudit->execute([
            'user_id' => $user['id'],
            'item_id' => $itemId,
            'after_data' => json_encode([
                'section' => $sectionKey,
                'name' => $itemMetadata['name'],
                'unit' => $itemMetadata['unit'],
                'unitPrice' => $itemMetadata['hasUnitPrice'] ? (float) $itemMetadata['unitPrice'] : null,
                'dpriPrice' => $itemMetadata['hasDpriPrice'] ? (float) $itemMetadata['dpriPrice'] : null,
                'category' => $itemMetadata['hasCategory'] ? $itemMetadata['category'] : null,
                'otherCategory' => $itemMetadata['hasOtherCategory'] ? $itemMetadata['otherCategory'] : null,
                'lotNumber' => $itemMetadata['lotNumber'],
                'expiryDate' => $itemMetadata['expiryDate'],
            ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
        ]);
    }

    $priorSnapshotQuery = $connection->prepare(
        'SELECT year, month, beginning_balance FROM monthly_balances
         WHERE lot_id = :lot_id AND (year < :year OR (year = :same_year AND month < :month))
         ORDER BY year DESC, month DESC LIMIT 1'
    );
    $priorSnapshotQuery->execute(['lot_id' => $lotId, 'year' => $year, 'same_year' => $year, 'month' => $monthNumber]);
    $priorSnapshot = $priorSnapshotQuery->fetch();
    $priorStart = $priorSnapshot
        ? sprintf('%04d-%02d-01', (int) $priorSnapshot['year'], (int) $priorSnapshot['month'])
        : null;
    $historicalBalance = $priorSnapshot ? (float) $priorSnapshot['beginning_balance'] : 0.0;
    if ($priorStart !== null) {
        $historicalQuery = $connection->prepare(
            'SELECT movement_type, quantity FROM stock_movements
             WHERE lot_id = :lot_id AND movement_date >= :start_date AND movement_date < :end_date
               AND voided_at IS NULL ORDER BY movement_date, movement_id'
        );
        $historicalQuery->execute(['lot_id' => $lotId, 'start_date' => $priorStart, 'end_date' => $startDate]);
        foreach ($historicalQuery->fetchAll() as $historical) {
            $historicalBalance += in_array($historical['movement_type'], ['in', 'adjustment_in'], true)
                ? (float) $historical['quantity'] : -(float) $historical['quantity'];
        }
    }
    $currentMonthBalance = $connection->prepare(
        'SELECT beginning_balance FROM monthly_balances WHERE lot_id = :lot_id AND year = :year AND month = :month'
    );
    $currentMonthBalance->execute(['lot_id' => $lotId, 'year' => $year, 'month' => $monthNumber]);
    $savedCurrentBalance = $currentMonthBalance->fetchColumn();
    if ($priorSnapshot && abs((float) $beginning - $historicalBalance) > 0.0005) {
        $connection->rollBack();
        api_json(409, ['error' => 'This is a carry-forward month. Its beginning balance must match the previous month’s saved ending balance.']);
    }

    $existingQuery = $connection->prepare(
        'SELECT movement_id, movement_type, movement_date, quantity, counterparty,
                reference, remarks, days_to_consume
         FROM stock_movements WHERE lot_id = :lot_id AND movement_date >= :start_date
           AND movement_date < :end_date AND voided_at IS NULL
         ORDER BY movement_date, movement_id FOR UPDATE'
    );
    $existingQuery->execute(['lot_id' => $lotId, 'start_date' => $startDate, 'end_date' => $endDate]);
    $existingRows = $existingQuery->fetchAll();
    $existingById = [];
    foreach ($existingRows as $existing) $existingById[(int) $existing['movement_id']] = $existing;
    foreach ($known as $id => $_) {
        if (!isset($existingById[$id])) {
            $connection->rollBack();
            api_json(409, ['error' => 'A saved movement changed since this Stock Card was opened. Refresh and try again.']);
        }
    }
    foreach ($normalized as $entry) {
        if ($entry['movementId'] !== null && !isset($existingById[$entry['movementId']])) {
            $connection->rollBack();
            api_json(409, ['error' => 'A Stock Card movement does not belong to this item and month.']);
        }
    }

    $audit = $connection->prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, before_data, after_data)
         VALUES (:user_id, :action, :entity_type, :entity_id, :before_data, :after_data)'
    );
    $retained = [];
    foreach ($normalized as $entry) {
        if ($entry['movementId'] === null) {
            $insert = $connection->prepare(
                'INSERT INTO stock_movements
                   (lot_id, movement_type, movement_date, quantity, counterparty, reference, remarks, days_to_consume, recorded_by)
                 VALUES (:lot_id, :movement_type, :movement_date, :quantity, :counterparty, :reference, :remarks, :days_to_consume, :recorded_by)'
            );
            $insert->execute([
                'lot_id' => $lotId, 'movement_type' => $entry['type'], 'movement_date' => $entry['date'],
                'quantity' => $entry['quantity'], 'counterparty' => $entry['counterparty'] ?: null,
                'reference' => $entry['reference'] ?: null, 'remarks' => $entry['remarks'] ?: null,
                'days_to_consume' => $entry['days'] ?: null, 'recorded_by' => $user['id'],
            ]);
            $newId = (int) $connection->lastInsertId();
            $retained[$newId] = true;
            $audit->execute([
                'user_id' => $user['id'], 'action' => 'stock.' . $entry['type'],
                'entity_type' => 'stock_movement', 'entity_id' => $newId, 'before_data' => null,
                'after_data' => json_encode($entry, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            ]);
            continue;
        }
        $id = $entry['movementId'];
        $retained[$id] = true;
        $old = $existingById[$id];
        $update = $connection->prepare(
            'UPDATE stock_movements SET movement_type = :movement_type, movement_date = :movement_date,
                quantity = :quantity, counterparty = :counterparty, reference = :reference,
                remarks = :remarks, days_to_consume = :days_to_consume
             WHERE movement_id = :movement_id'
        );
        $update->execute([
            'movement_type' => $entry['type'], 'movement_date' => $entry['date'], 'quantity' => $entry['quantity'],
            'counterparty' => $entry['counterparty'] ?: null, 'reference' => $entry['reference'] ?: null,
            'remarks' => $entry['remarks'] ?: null, 'days_to_consume' => $entry['days'] ?: null, 'movement_id' => $id,
        ]);
        $audit->execute([
            'user_id' => $user['id'], 'action' => 'stock_card.movement_updated',
            'entity_type' => 'stock_movement', 'entity_id' => $id,
            'before_data' => json_encode($old, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            'after_data' => json_encode($entry, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
        ]);
    }

    $void = $connection->prepare(
        'UPDATE stock_movements SET voided_at = NOW(), voided_by = :user_id,
            void_reason = :reason WHERE movement_id = :movement_id AND voided_at IS NULL'
    );
    foreach ($known as $id => $_) {
        if (isset($retained[$id])) continue;
        $old = $existingById[$id];
        $void->execute(['user_id' => $user['id'], 'reason' => 'Removed from Stock Card', 'movement_id' => $id]);
        $audit->execute([
            'user_id' => $user['id'], 'action' => 'stock_card.movement_removed',
            'entity_type' => 'stock_movement', 'entity_id' => $id,
            'before_data' => json_encode($old, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            'after_data' => json_encode(['voided' => true, 'reason' => 'Removed from Stock Card'], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
        ]);
    }

    $saveBeginning = $connection->prepare(
        'INSERT INTO monthly_balances (lot_id, year, month, beginning_balance, recorded_by)
         VALUES (:lot_id, :year, :month, :beginning_balance, :recorded_by)
         ON DUPLICATE KEY UPDATE beginning_balance = VALUES(beginning_balance), recorded_by = VALUES(recorded_by)'
    );
    $saveBeginning->execute([
        'lot_id' => $lotId, 'year' => $year, 'month' => $monthNumber,
        'beginning_balance' => (float) $beginning, 'recorded_by' => $user['id'],
    ]);

    $finalRowsQuery = $connection->prepare(
        'SELECT movement_type, movement_date, quantity FROM stock_movements
         WHERE lot_id = :lot_id AND movement_date >= :start_date AND movement_date < :end_date
           AND voided_at IS NULL ORDER BY movement_date, movement_id'
    );
    $finalRowsQuery->execute(['lot_id' => $lotId, 'start_date' => $startDate, 'end_date' => $endDate]);
    $balance = (float) $beginning;
    foreach ($finalRowsQuery->fetchAll() as $movement) {
        $balance += in_array($movement['movement_type'], ['in', 'adjustment_in'], true)
            ? (float) $movement['quantity'] : -(float) $movement['quantity'];
        if ($balance < -0.0005) {
            $connection->rollBack();
            api_json(409, ['error' => 'These Stock Card changes would make the stock balance negative. Correct the entries and try again.']);
        }
    }
    $futureRowsQuery = $connection->prepare(
        'SELECT movement_type, movement_date, quantity FROM stock_movements
         WHERE lot_id = :lot_id AND movement_date >= :end_date AND voided_at IS NULL
         ORDER BY movement_date, movement_id'
    );
    $futureRowsQuery->execute(['lot_id' => $lotId, 'end_date' => $endDate]);
    foreach ($futureRowsQuery->fetchAll() as $futureMovement) {
        $balance += in_array($futureMovement['movement_type'], ['in', 'adjustment_in'], true)
            ? (float) $futureMovement['quantity'] : -(float) $futureMovement['quantity'];
        if ($balance < -0.0005) {
            $connection->rollBack();
            api_json(409, [
                'error' => 'These Stock Card changes would make the balance negative on '
                    . $futureMovement['movement_date'] . '. Correct the later movements first.',
            ]);
        }
    }
    $audit->execute([
        'user_id' => $user['id'], 'action' => 'stock_card.saved', 'entity_type' => 'monthly_balance',
        'entity_id' => $lotId, 'before_data' => json_encode(['beginningBalance' => $savedCurrentBalance === false ? $historicalBalance : (float) $savedCurrentBalance], JSON_THROW_ON_ERROR),
        'after_data' => json_encode(['month' => $month, 'beginningBalance' => (float) $beginning, 'endingBalance' => $balance], JSON_THROW_ON_ERROR),
    ]);
    carry_forward_lot_balances($connection, $lotId, $year, $monthNumber);
    $connection->commit();
} catch (PDOException $error) {
    if ($connection->inTransaction()) $connection->rollBack();
    error_log('Stock Card save failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not save the Stock Card to the database.']);
}

api_json(200, ['saved' => true, 'section' => $sectionKey, 'month' => $month, 'endingBalance' => $balance]);
