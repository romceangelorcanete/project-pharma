-- Give active inventory items their own visible sequence within each section.
-- Internal item_id/lot_id values and all stock-movement foreign keys stay intact.
-- Run once against the existing pharma_inventory database.

START TRANSACTION;

DROP TEMPORARY TABLE IF EXISTS section_stock_number_migration;
CREATE TEMPORARY TABLE section_stock_number_migration AS
SELECT current_item.item_id,
       CAST(COUNT(previous_item.item_id) AS CHAR(80)) AS stock_no
FROM items AS current_item
JOIN items AS previous_item
  ON previous_item.stock_type_id = current_item.stock_type_id
 AND previous_item.is_active = 1
 AND previous_item.item_id <= current_item.item_id
WHERE current_item.is_active = 1
GROUP BY current_item.item_id;

-- Clear first so existing stock_no values cannot collide while resequencing.
UPDATE items SET stock_no = NULL;

UPDATE items AS target
JOIN section_stock_number_migration AS sequence_map
  ON sequence_map.item_id = target.item_id
SET target.stock_no = sequence_map.stock_no;

DROP TEMPORARY TABLE section_stock_number_migration;
COMMIT;
