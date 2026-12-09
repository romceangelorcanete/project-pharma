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
$beginningBalanceScope = $body['beginningBalanceScope'] ?? 'lot';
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
if (!is_numeric($beginning) || !is_finite((float) $beginning) || (float) $beginning < 0
    || !in_array($beginningBalanceScope, ['lot', 'item'], true)
    || !is_array($entries) || count($entries) > 1000 || !is_array($knownIds)) {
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
$itemBeginning = (float) $beginning;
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
    $entryLotId = filter_var($entry['lotId'] ?? null, FILTER_VALIDATE_INT);
    $entryLotId = ($entryLotId === false || $entryLotId === null || $entryLotId < 1) ? null : $entryLotId;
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
        'lotId' => $entryLotId,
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
    $connection->exec(
        'CREATE TABLE IF NOT EXISTS item_lot_retirements (
            lot_id INT UNSIGNED NOT NULL,
            retired_year SMALLINT UNSIGNED NOT NULL,
            retired_month TINYINT UNSIGNED NOT NULL,
            retired_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (lot_id),
            CONSTRAINT fk_lot_retirement_lot FOREIGN KEY (lot_id) REFERENCES item_lots (lot_id) ON DELETE CASCADE
        ) ENGINE=InnoDB'
    );
    $connection->beginTransaction();
    $lotQuery = $connection->prepare(
        'SELECT l.lot_id, i.item_id, s.stock_type_id, s.name AS section
         FROM item_lots l JOIN items i ON i.item_id = l.item_id
         JOIN stock_types s ON s.stock_type_id = i.stock_type_id
         WHERE l.lot_id = :lot_id AND i.item_id = :item_id
           AND i.is_active = 1
           AND (
               l.is_active = 1 OR EXISTS (
                   SELECT 1 FROM item_lot_retirements retired
                   WHERE retired.lot_id = l.lot_id
                     AND (retired.retired_year > :retired_year
                          OR (retired.retired_year = :retired_same_year AND retired.retired_month > :retired_month))
               ) OR (
                   NOT EXISTS (SELECT 1 FROM item_lot_retirements known_retirement WHERE known_retirement.lot_id = l.lot_id)
                   AND EXISTS (
                       SELECT 1 FROM monthly_balances historical_balance
                       WHERE historical_balance.lot_id = l.lot_id
                         AND CONCAT(historical_balance.year, \'-\', LPAD(historical_balance.month, 2, \'0\')) >= :legacy_period
                   )
                   AND EXISTS (
                       SELECT 1 FROM item_lots later_active_lot
                       JOIN monthly_balances later_active_balance ON later_active_balance.lot_id = later_active_lot.lot_id
                       WHERE later_active_lot.item_id = i.item_id AND later_active_lot.is_active = 1
                         AND CONCAT(later_active_balance.year, \'-\', LPAD(later_active_balance.month, 2, \'0\')) > :legacy_active_period
                   )
               )
           ) FOR UPDATE'
    );
    $lotQuery->execute([
        'lot_id' => $lotId,
        'item_id' => $itemId,
        'retired_year' => $year,
        'retired_same_year' => $year,
        'retired_month' => $monthNumber,
        'legacy_period' => $month,
        'legacy_active_period' => $month,
    ]);
    $lot = $lotQuery->fetch();
    if (!$lot || $lot['section'] !== $sections[$sectionKey]) {
        $connection->rollBack();
        api_json(404, ['error' => 'The item lot was not found in that section.']);
    }

    // Item Stock Cards can contain movements from several lots. Keep each
    // saved movement attached to its lot, while allowing only lots visible
    // for this item and selected month.
    $visibleLotsQuery = $connection->prepare(
        'SELECT l.lot_id
         FROM item_lots l
         LEFT JOIN item_lot_retirements r ON r.lot_id = l.lot_id
         WHERE l.item_id = :item_id
           AND (
               (l.is_active = 1 AND (
                   EXISTS (
                       SELECT 1 FROM monthly_balances saved_balance
                       WHERE saved_balance.lot_id = l.lot_id
                         AND saved_balance.year * 100 + saved_balance.month <= :active_cutoff
                   ) OR (
                       l.created_at < :created_before
                       AND NOT EXISTS (
                           SELECT 1 FROM monthly_balances future_balance
                           WHERE future_balance.lot_id = l.lot_id
                             AND future_balance.year * 100 + future_balance.month > :active_future_cutoff
                       )
                   )
               ))
               OR (l.is_active = 0 AND r.lot_id IS NOT NULL
                   AND (r.retired_year > :retired_year OR
                        (r.retired_year = :retired_same_year AND r.retired_month > :retired_month))
                   AND EXISTS (
                       SELECT 1 FROM monthly_balances retired_balance
                       WHERE retired_balance.lot_id = l.lot_id
                         AND retired_balance.year * 100 + retired_balance.month <= :retired_cutoff
                   ))
               OR (l.is_active = 0 AND r.lot_id IS NULL
                   AND EXISTS (
                       SELECT 1 FROM monthly_balances legacy_balance
                       WHERE legacy_balance.lot_id = l.lot_id
                         AND legacy_balance.year * 100 + legacy_balance.month >= :legacy_cutoff
                   )
                   AND EXISTS (
                       SELECT 1 FROM item_lots later_lot
                       JOIN monthly_balances later_balance ON later_balance.lot_id = later_lot.lot_id
                       WHERE later_lot.item_id = l.item_id AND later_lot.is_active = 1
                         AND later_balance.year * 100 + later_balance.month > :later_cutoff
                   ))
           )'
    );
    $visibleLotsQuery->execute([
        'item_id' => $itemId,
        'active_cutoff' => $year * 100 + $monthNumber,
        'created_before' => $endDate,
        'active_future_cutoff' => $year * 100 + $monthNumber,
        'retired_year' => $year,
        'retired_same_year' => $year,
        'retired_month' => $monthNumber,
        'retired_cutoff' => $year * 100 + $monthNumber,
        'legacy_cutoff' => $year * 100 + $monthNumber,
        'later_cutoff' => $year * 100 + $monthNumber,
    ]);
    $visibleLotIds = array_fill_keys(array_map('intval', $visibleLotsQuery->fetchAll(PDO::FETCH_COLUMN),), true);
    foreach ($normalized as &$entry) {
        $entry['lotId'] = $entry['lotId'] ?? (int) $lotId;
        if (!isset($visibleLotIds[(int) $entry['lotId']])) {
            $connection->rollBack();
            api_json(422, ['error' => 'A Stock Card row refers to a lot that is not available in this month.']);
        }
    }
    unset($entry);

    // Capture the item's combined ending stock before moving current-month
    // movements between lots. Later month openings must follow the item total,
    // rather than the replacement lot's old zero balance.
    $oldItemEndingQuery = $connection->prepare(
        'SELECT COALESCE(SUM(COALESCE(b.beginning_balance, 0) + COALESCE(movement_totals.delta, 0)), 0)
         FROM item_lots l
         LEFT JOIN monthly_balances b ON b.lot_id = l.lot_id AND b.year = :year AND b.month = :month
         LEFT JOIN (
             SELECT lot_id, SUM(CASE
                 WHEN movement_type IN (\'in\', \'adjustment_in\') THEN quantity
                 WHEN movement_type IN (\'out\', \'adjustment_out\') THEN -quantity
                 ELSE 0 END) AS delta
             FROM stock_movements
             WHERE movement_date >= :start_date AND movement_date < :end_date AND voided_at IS NULL
             GROUP BY lot_id
         ) movement_totals ON movement_totals.lot_id = l.lot_id
         WHERE l.item_id = :item_id AND l.lot_id IN (' . implode(',', array_map('intval', array_keys($visibleLotIds))) . ')'
    );
    $oldItemEndingQuery->execute([
        'year' => $year,
        'month' => $monthNumber,
        'start_date' => $startDate,
        'end_date' => $endDate,
        'item_id' => $itemId,
    ]);
    $oldItemEndingBalance = (float) $oldItemEndingQuery->fetchColumn();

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
        $deactivateLot = $connection->prepare(
            'UPDATE item_lots SET is_active = 0
             WHERE lot_id = :lot_id AND item_id = :item_id AND is_active = 1'
        );
        $retireLot = $connection->prepare(
            'INSERT INTO item_lot_retirements (lot_id, retired_year, retired_month)
             VALUES (:lot_id, :year, :month)
             ON DUPLICATE KEY UPDATE retired_year = VALUES(retired_year), retired_month = VALUES(retired_month), retired_at = CURRENT_TIMESTAMP'
        );
        $currentLotMovements = $connection->prepare(
            'SELECT movement_id, movement_type, movement_date, quantity, counterparty, reference, remarks, days_to_consume
             FROM stock_movements
             WHERE lot_id = :lot_id AND movement_date >= :start_date AND movement_date < :end_date
               AND voided_at IS NULL FOR UPDATE'
        );
        $moveCurrentLotMovement = $connection->prepare(
            'UPDATE stock_movements SET lot_id = :target_lot_id
             WHERE movement_id = :movement_id AND lot_id = :source_lot_id'
        );
        $movementTransferAudit = $connection->prepare(
            'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, before_data, after_data)
             VALUES (:user_id, \'stock_card.lot_movement_reassigned\', \'stock_movement\', :movement_id, :before_data, :after_data)'
        );
        foreach ($removedLotIds as $removedLotId) {
            if ($removedLotId === (int) $lotId) {
                $connection->rollBack();
                api_json(422, ['error' => 'Keep the replacement lot active when removing another lot.']);
            }
            $removedLotQuery->execute(['lot_id' => $removedLotId, 'item_id' => $itemId]);
            $removedLot = $removedLotQuery->fetch();
            if (!$removedLot) {
                $connection->rollBack();
                api_json(409, ['error' => 'A lot selected for removal is no longer active. Refresh the inventory and try again.']);
            }
            // Retire the lot for the selected month, but keep its current-month
            // receipts and issues by attaching them to the surviving lot.
            // Earlier-month movements remain on the retired lot as history.
            $currentLotMovements->execute([
                'lot_id' => $removedLotId,
                'start_date' => $startDate,
                'end_date' => $endDate,
            ]);
            foreach ($currentLotMovements->fetchAll(PDO::FETCH_ASSOC) as $currentMovement) {
                $moveCurrentLotMovement->execute([
                    'target_lot_id' => $lotId,
                    'movement_id' => (int) $currentMovement['movement_id'],
                    'source_lot_id' => $removedLotId,
                ]);
                $movementTransferAudit->execute([
                    'user_id' => $user['id'],
                    'movement_id' => (int) $currentMovement['movement_id'],
                    'before_data' => json_encode([
                        'lotId' => $removedLotId,
                        'lotNumber' => $removedLot['lot_number'],
                        'movement' => $currentMovement,
                    ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                    'after_data' => json_encode([
                        'lotId' => (int) $lotId,
                        'month' => $month,
                        'movement' => $currentMovement,
                    ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                ]);
            }
            $retireLot->execute(['lot_id' => $removedLotId, 'year' => $year, 'month' => $monthNumber]);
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
             WHERE lot_id = :lot_id AND item_id = :item_id'
        );
        foreach ($normalizedAdditionalLots as $additionalLot) {
            $bindings = [
                'item_id' => $itemId,
                'lot_number' => $additionalLot['number'] === '' ? null : $additionalLot['number'],
                'expiry_date' => $additionalLot['expiry'] === '' ? null : $additionalLot['expiry'],
            ];
            if ($additionalLot['lotId'] !== null) {
                $existingLot = $connection->prepare(
                    'SELECT l.lot_id FROM item_lots l
                     LEFT JOIN item_lot_retirements retired ON retired.lot_id = l.lot_id
                     WHERE l.lot_id = :lot_id AND l.item_id = :item_id
                       AND (l.is_active = 1 OR (retired.lot_id IS NOT NULL AND
                            (retired.retired_year > :retired_year OR
                             (retired.retired_year = :retired_same_year AND retired.retired_month > :retired_month)))
                            OR (retired.lot_id IS NULL AND EXISTS (
                                SELECT 1 FROM monthly_balances historical_balance
                                WHERE historical_balance.lot_id = l.lot_id
                                  AND CONCAT(historical_balance.year, \'-\', LPAD(historical_balance.month, 2, \'0\')) >= :legacy_period
                            ) AND EXISTS (
                                SELECT 1 FROM item_lots later_active_lot
                                JOIN monthly_balances later_active_balance ON later_active_balance.lot_id = later_active_lot.lot_id
                                WHERE later_active_lot.item_id = l.item_id AND later_active_lot.is_active = 1
                                  AND CONCAT(later_active_balance.year, \'-\', LPAD(later_active_balance.month, 2, \'0\')) > :legacy_active_period
                            )))
                     FOR UPDATE'
                );
                $existingLot->execute([
                    'lot_id' => $additionalLot['lotId'],
                    'item_id' => $itemId,
                    'retired_year' => $year,
                    'retired_same_year' => $year,
                    'retired_month' => $monthNumber,
                    'legacy_period' => $month,
                    'legacy_active_period' => $month,
                ]);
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
    $consolidatedHistoricalBalance = $historicalBalance;
    $periodRetirementQuery = $connection->prepare(
        'SELECT 1 FROM item_lot_retirements r
         JOIN item_lots l ON l.lot_id = r.lot_id
         WHERE l.item_id = :item_id AND r.retired_year = :year AND r.retired_month = :month
         LIMIT 1'
    );
    $periodRetirementQuery->execute(['item_id' => $itemId, 'year' => $year, 'month' => $monthNumber]);
    $hasPeriodRetirements = $periodRetirementQuery->fetchColumn() !== false;
    $needsConsolidatedOpening = $removedLotIds || $hasPeriodRetirements;
    if ($needsConsolidatedOpening) {
        // When lots are removed, fold their prior-month stock into the
        // surviving lot's opening balance. This is an opening-balance
        // consolidation, not a new receipt/transfer movement.
        $consolidationLotsQuery = $connection->prepare(
            'SELECT l.lot_id
             FROM item_lots l
             LEFT JOIN item_lot_retirements retired ON retired.lot_id = l.lot_id
             WHERE l.item_id = :item_id
               AND (l.is_active = 1 OR retired.retired_year > :year
                    OR (retired.retired_year = :same_year AND retired.retired_month >= :month))'
        );
        $consolidationLotsQuery->execute([
            'item_id' => $itemId,
            'year' => $year,
            'same_year' => $year,
            'month' => $monthNumber,
        ]);
        $consolidatedHistoricalBalance = 0.0;
        $lotBalanceQuery = $connection->prepare(
            'SELECT year, month, beginning_balance FROM monthly_balances
             WHERE lot_id = :lot_id
               AND (year < :year OR (year = :same_year AND month < :month))
             ORDER BY year DESC, month DESC LIMIT 1'
        );
        $currentOpeningQuery = $connection->prepare(
            'SELECT beginning_balance FROM monthly_balances
             WHERE lot_id = :lot_id AND year = :year AND month = :month'
        );
        $lotMovementQuery = $connection->prepare(
            'SELECT COALESCE(SUM(CASE
                 WHEN movement_type IN (\'in\', \'adjustment_in\') THEN quantity
                 WHEN movement_type IN (\'out\', \'adjustment_out\') THEN -quantity
                 ELSE 0 END), 0)
             FROM stock_movements
             WHERE lot_id = :lot_id AND movement_date >= :start_date AND movement_date < :end_date
               AND voided_at IS NULL'
        );
        foreach ($consolidationLotsQuery->fetchAll(PDO::FETCH_COLUMN) as $consolidationLotId) {
            $lotBalanceQuery->execute([
                'lot_id' => (int) $consolidationLotId,
                'year' => $year,
                'same_year' => $year,
                'month' => $monthNumber,
            ]);
            $lotSnapshot = $lotBalanceQuery->fetch(PDO::FETCH_ASSOC);
            if (!$lotSnapshot) {
                // First recorded month: its saved opening is the carried stock
                // that must move to the replacement lot. Its movements are
                // reassigned separately and must not be counted here.
                $currentOpeningQuery->execute([
                    'lot_id' => (int) $consolidationLotId,
                    'year' => $year,
                    'month' => $monthNumber,
                ]);
                $currentOpening = $currentOpeningQuery->fetchColumn();
                if ($currentOpening !== false) $consolidatedHistoricalBalance += (float) $currentOpening;
                continue;
            }
            $lotSnapshotStart = sprintf('%04d-%02d-01', (int) $lotSnapshot['year'], (int) $lotSnapshot['month']);
            $lotMovementQuery->execute([
                'lot_id' => (int) $consolidationLotId,
                'start_date' => $lotSnapshotStart,
                'end_date' => $startDate,
            ]);
            $consolidatedHistoricalBalance += (float) $lotSnapshot['beginning_balance']
                + (float) $lotMovementQuery->fetchColumn();
        }
    }
    $currentMonthBalance = $connection->prepare(
        'SELECT beginning_balance FROM monthly_balances WHERE lot_id = :lot_id AND year = :year AND month = :month'
    );
    $currentMonthBalance->execute(['lot_id' => $lotId, 'year' => $year, 'month' => $monthNumber]);
    $savedCurrentBalance = $currentMonthBalance->fetchColumn();
    $matchesPriorBalance = abs((float) $beginning - $historicalBalance) <= 0.0005;
    $matchesConsolidatedBalance = $needsConsolidatedOpening
        && abs((float) $beginning - $consolidatedHistoricalBalance) <= 0.0005;
    if ($needsConsolidatedOpening && !$matchesConsolidatedBalance) {
        // Removing old lots starts the selected month's replacement lot with
        // the database-calculated total from the prior month. Do not reject a
        // stale client-side sum here; retirements and lot edits can change that
        // total while the form is open.
        $beginning = $consolidatedHistoricalBalance;
        $itemBeginning = $consolidatedHistoricalBalance;
        $matchesConsolidatedBalance = true;
    }
    $priorItemSnapshotQuery = $connection->prepare(
        'SELECT 1 FROM item_lots previous_item_lot
         JOIN monthly_balances previous_item_balance ON previous_item_balance.lot_id = previous_item_lot.lot_id
         WHERE previous_item_lot.item_id = :item_id
           AND (previous_item_balance.year < :year
                OR (previous_item_balance.year = :same_year AND previous_item_balance.month < :month))
         LIMIT 1'
    );
    $priorItemSnapshotQuery->execute([
        'item_id' => $itemId,
        'year' => $year,
        'same_year' => $year,
        'month' => $monthNumber,
    ]);
    $hasPriorItemSnapshot = $priorItemSnapshotQuery->fetchColumn() !== false;
    // Validate the item's opening from its complete history. A selected lot
    // can have zero balance while another lot carries the item's stock.
    $priorItemHistoricalBalance = 0.0;
    $matchesPriorItemBalance = false;
    if ($hasPriorItemSnapshot) {
        $firstItemPeriodQuery = $connection->prepare(
            'SELECT MIN(balance.year * 100 + balance.month)
             FROM monthly_balances balance
             JOIN item_lots item_lot ON item_lot.lot_id = balance.lot_id
             WHERE item_lot.item_id = :item_id'
        );
        $firstItemPeriodQuery->execute(['item_id' => $itemId]);
        $firstItemPeriodNumber = (int) $firstItemPeriodQuery->fetchColumn();
        if ($firstItemPeriodNumber > 0) {
            $firstItemYear = intdiv($firstItemPeriodNumber, 100);
            $firstItemMonth = $firstItemPeriodNumber % 100;
            $firstItemStart = sprintf('%04d-%02d-01', $firstItemYear, $firstItemMonth);
            $firstItemOpeningQuery = $connection->prepare(
                'SELECT COALESCE(SUM(balance.beginning_balance), 0)
                 FROM monthly_balances balance
                 JOIN item_lots item_lot ON item_lot.lot_id = balance.lot_id
                 WHERE item_lot.item_id = :item_id AND balance.year = :year AND balance.month = :month'
            );
            $firstItemOpeningQuery->execute([
                'item_id' => $itemId,
                'year' => $firstItemYear,
                'month' => $firstItemMonth,
            ]);
            $priorItemHistoricalBalance = (float) $firstItemOpeningQuery->fetchColumn();
            $priorItemMovementQuery = $connection->prepare(
                'SELECT COALESCE(SUM(CASE
                     WHEN movement_type IN (\'in\', \'adjustment_in\') THEN quantity
                     WHEN movement_type IN (\'out\', \'adjustment_out\') THEN -quantity
                     ELSE 0 END), 0)
                 FROM stock_movements movement
                 JOIN item_lots item_lot ON item_lot.lot_id = movement.lot_id
                 WHERE item_lot.item_id = :item_id
                   AND movement.movement_date >= :start_date
                   AND movement.movement_date < :end_date
                   AND movement.voided_at IS NULL'
            );
            $priorItemMovementQuery->execute([
                'item_id' => $itemId,
                'start_date' => $firstItemStart,
                'end_date' => $startDate,
            ]);
            $priorItemHistoricalBalance += (float) $priorItemMovementQuery->fetchColumn();
            $itemBeginning = $priorItemHistoricalBalance;
            if (!$needsConsolidatedOpening) {
                $otherOpeningQuery = $connection->prepare(
                    'SELECT COALESCE(SUM(balance.beginning_balance), 0)
                     FROM monthly_balances balance
                     JOIN item_lots item_lot ON item_lot.lot_id = balance.lot_id
                     WHERE item_lot.item_id = :item_id AND item_lot.lot_id <> :lot_id
                       AND balance.year = :year AND balance.month = :month'
                );
                $otherOpeningQuery->execute([
                    'item_id' => $itemId,
                    'lot_id' => $lotId,
                    'year' => $year,
                    'month' => $monthNumber,
                ]);
                $otherOpeningBalance = (float) $otherOpeningQuery->fetchColumn();
                // Restore the prior item ending while accounting for sibling
                // lots that already have an opening saved in this period.
                $beginning = max(0.0, $priorItemHistoricalBalance - $otherOpeningBalance);
                $matchesPriorItemBalance = abs((float) $beginning + $otherOpeningBalance - $priorItemHistoricalBalance) <= 0.0005;
            } else {
                $matchesPriorItemBalance = abs((float) $beginning - $priorItemHistoricalBalance) <= 0.0005;
            }
        }
    }
    if (!$hasPriorItemSnapshot && $beginningBalanceScope === 'item' && !$needsConsolidatedOpening) {
        $otherOpeningQuery = $connection->prepare(
            'SELECT COALESCE(SUM(balance.beginning_balance), 0)
             FROM monthly_balances balance
             JOIN item_lots item_lot ON item_lot.lot_id = balance.lot_id
             WHERE item_lot.item_id = :item_id AND item_lot.lot_id <> :lot_id
               AND balance.year = :year AND balance.month = :month'
        );
        $otherOpeningQuery->execute([
            'item_id' => $itemId,
            'lot_id' => $lotId,
            'year' => $year,
            'month' => $monthNumber,
        ]);
        $beginning = max(0.0, (float) $beginning - (float) $otherOpeningQuery->fetchColumn());
    }
    $invalidCarryForwardOpening = $priorSnapshot
        ? (!$matchesPriorBalance && !$matchesConsolidatedBalance && !$matchesPriorItemBalance)
        : ($hasPriorItemSnapshot && (float) $beginning > 0.0005
            && !$matchesConsolidatedBalance && !$matchesPriorItemBalance);
    if ($invalidCarryForwardOpening) {
        $connection->rollBack();
        api_json(409, ['error' => 'This is a carry-forward month. Its beginning balance must match the previous month’s saved ending balance.']);
    }

    $existingQuery = $connection->prepare(
        'SELECT m.movement_id, m.lot_id, m.movement_type, m.movement_date, m.quantity, m.counterparty,
                m.reference, m.remarks, m.days_to_consume
         FROM stock_movements m
         JOIN item_lots l ON l.lot_id = m.lot_id
         WHERE l.item_id = :item_id AND m.lot_id IN (' . implode(',', array_map('intval', array_keys($visibleLotIds))) . ')
           AND m.movement_date >= :start_date
           AND m.movement_date < :end_date AND m.voided_at IS NULL
         ORDER BY m.movement_date, m.movement_id FOR UPDATE'
    );
    $existingQuery->execute(['item_id' => $itemId, 'start_date' => $startDate, 'end_date' => $endDate]);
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
                'lot_id' => $entry['lotId'], 'movement_type' => $entry['type'], 'movement_date' => $entry['date'],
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
        $isDailyConsumption = trim((string) ($old['reference'] ?? '')) === 'Daily consumption'
            || trim((string) ($old['remarks'] ?? '')) === 'Entered directly in inventory table'
            || trim((string) ($old['days_to_consume'] ?? '')) === '__daily_consumption_cell__';
        $savedReference = $isDailyConsumption ? 'Daily consumption' : ($entry['reference'] ?: null);
        $savedRemarks = $isDailyConsumption ? null : ($entry['remarks'] ?: null);
        $savedDays = trim((string) ($old['days_to_consume'] ?? '')) === '__daily_consumption_cell__'
            ? null
            : ($entry['days'] ?: null);
        $update = $connection->prepare(
            'UPDATE stock_movements SET lot_id = :lot_id, movement_type = :movement_type, movement_date = :movement_date,
                quantity = :quantity, counterparty = :counterparty, reference = :reference,
                remarks = :remarks, days_to_consume = :days_to_consume
             WHERE movement_id = :movement_id'
        );
        $update->execute([
            'lot_id' => $entry['lotId'], 'movement_type' => $entry['type'], 'movement_date' => $entry['date'], 'quantity' => $entry['quantity'],
            'counterparty' => $entry['counterparty'] ?: null, 'reference' => $savedReference,
            'remarks' => $savedRemarks, 'days_to_consume' => $savedDays, 'movement_id' => $id,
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
        'SELECT m.movement_type, m.movement_date, m.quantity
         FROM stock_movements m
         JOIN item_lots l ON l.lot_id = m.lot_id
         WHERE l.item_id = :item_id AND m.movement_date >= :start_date AND m.movement_date < :end_date
           AND m.voided_at IS NULL ORDER BY m.movement_date, m.movement_id'
    );
    $finalRowsQuery->execute(['item_id' => $itemId, 'start_date' => $startDate, 'end_date' => $endDate]);
    $balance = $itemBeginning;
    foreach ($finalRowsQuery->fetchAll() as $movement) {
        $balance += in_array($movement['movement_type'], ['in', 'adjustment_in'], true)
            ? (float) $movement['quantity'] : -(float) $movement['quantity'];
        if ($balance < -0.0005) {
            $connection->rollBack();
            api_json(409, ['error' => 'These Stock Card changes would make the stock balance negative. Correct the entries and try again.']);
        }
    }
    $audit->execute([
        'user_id' => $user['id'], 'action' => 'stock_card.saved', 'entity_type' => 'monthly_balance',
        'entity_id' => $lotId, 'before_data' => json_encode(['beginningBalance' => $savedCurrentBalance === false ? $historicalBalance : (float) $savedCurrentBalance], JSON_THROW_ON_ERROR),
        'after_data' => json_encode(['month' => $month, 'beginningBalance' => (float) $beginning, 'endingBalance' => $balance], JSON_THROW_ON_ERROR),
    ]);
    $postSaveVisibleLotsQuery = $connection->prepare(
        'SELECT l.lot_id
         FROM item_lots l
         LEFT JOIN item_lot_retirements r ON r.lot_id = l.lot_id
         WHERE l.item_id = :item_id
           AND (
               (l.is_active = 1 AND (
                   EXISTS (SELECT 1 FROM monthly_balances b WHERE b.lot_id = l.lot_id
                           AND b.year * 100 + b.month <= :active_cutoff)
                   OR (l.created_at < :created_before AND NOT EXISTS (
                       SELECT 1 FROM monthly_balances f WHERE f.lot_id = l.lot_id
                         AND f.year * 100 + f.month > :future_cutoff
                   ))
               ))
               OR (l.is_active = 0 AND r.lot_id IS NOT NULL
                   AND (r.retired_year > :retired_year OR
                        (r.retired_year = :retired_same_year AND r.retired_month > :retired_month))
                   AND EXISTS (SELECT 1 FROM monthly_balances b WHERE b.lot_id = l.lot_id
                               AND b.year * 100 + b.month <= :retired_cutoff))
               OR (l.is_active = 0 AND r.lot_id IS NULL
                   AND EXISTS (SELECT 1 FROM monthly_balances b WHERE b.lot_id = l.lot_id
                               AND b.year * 100 + b.month >= :legacy_cutoff)
                   AND EXISTS (SELECT 1 FROM item_lots ll
                               JOIN monthly_balances lb ON lb.lot_id = ll.lot_id
                               WHERE ll.item_id = l.item_id AND ll.is_active = 1
                                 AND lb.year * 100 + lb.month > :later_cutoff))
           )'
    );
    $postSaveVisibleLotsQuery->execute([
        'item_id' => $itemId,
        'active_cutoff' => $year * 100 + $monthNumber,
        'created_before' => $endDate,
        'future_cutoff' => $year * 100 + $monthNumber,
        'retired_year' => $year,
        'retired_same_year' => $year,
        'retired_month' => $monthNumber,
        'retired_cutoff' => $year * 100 + $monthNumber,
        'legacy_cutoff' => $year * 100 + $monthNumber,
        'later_cutoff' => $year * 100 + $monthNumber,
    ]);
    $postSaveVisibleLotIds = array_map('intval', $postSaveVisibleLotsQuery->fetchAll(PDO::FETCH_COLUMN));
    if (!$postSaveVisibleLotIds) $postSaveVisibleLotIds = [(int) $lotId];
    $newItemEndingQuery = $connection->prepare(
        'SELECT COALESCE(SUM(COALESCE(b.beginning_balance, 0) + COALESCE(movement_totals.delta, 0)), 0)
         FROM item_lots l
         LEFT JOIN monthly_balances b ON b.lot_id = l.lot_id AND b.year = :year AND b.month = :month
         LEFT JOIN (
             SELECT lot_id, SUM(CASE
                 WHEN movement_type IN (\'in\', \'adjustment_in\') THEN quantity
                 WHEN movement_type IN (\'out\', \'adjustment_out\') THEN -quantity
                 ELSE 0 END) AS delta
             FROM stock_movements
             WHERE movement_date >= :start_date AND movement_date < :end_date AND voided_at IS NULL
             GROUP BY lot_id
         ) movement_totals ON movement_totals.lot_id = l.lot_id
         WHERE l.item_id = :item_id AND l.lot_id IN (' . implode(',', $postSaveVisibleLotIds) . ')'
    );
    $newItemEndingQuery->execute([
        'year' => $year,
        'month' => $monthNumber,
        'start_date' => $startDate,
        'end_date' => $endDate,
        'item_id' => $itemId,
    ]);
    $newItemEndingBalance = (float) $newItemEndingQuery->fetchColumn();
    carry_forward_lot_balances($connection, $lotId, $year, $monthNumber, $newItemEndingBalance - $oldItemEndingBalance);
    $connection->commit();
} catch (PDOException $error) {
    if ($connection->inTransaction()) $connection->rollBack();
    error_log('Stock Card save failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not save the Stock Card to the database.']);
}

api_json(200, ['saved' => true, 'section' => $sectionKey, 'month' => $month, 'endingBalance' => $balance]);
