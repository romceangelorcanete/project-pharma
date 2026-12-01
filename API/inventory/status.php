<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

api_require_method('GET');
api_require_roles(['admin', 'pharmacist']);

try {
    $connection = api_db();
    foreach (['stock_types', 'items', 'item_lots', 'monthly_balances', 'stock_movements'] as $table) {
        $connection->query('SELECT 1 FROM `' . $table . '` LIMIT 0');
    }
} catch (PDOException $error) {
    error_log('Inventory database health check failed: ' . $error->getMessage());
    api_json(503, ['status' => 'disconnected', 'error' => 'Inventory database is unavailable.']);
}

api_json(200, ['status' => 'connected']);
