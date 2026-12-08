CREATE DATABASE IF NOT EXISTS pharma_inventory
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE pharma_inventory;

-- Authentication and account tables. Existing users are preserved by IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS roles (
  role_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  role_name VARCHAR(50) NOT NULL,
  PRIMARY KEY (role_id),
  UNIQUE KEY uq_roles_role_name (role_name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS users (
  user_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  full_name VARCHAR(150) NOT NULL,
  position_title VARCHAR(100) NOT NULL DEFAULT '',
  username VARCHAR(80) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  UNIQUE KEY uq_users_username (username)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INT UNSIGNED NOT NULL,
  role_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, role_id),
  CONSTRAINT fk_user_roles_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE CASCADE,
  CONSTRAINT fk_user_roles_role FOREIGN KEY (role_id)
    REFERENCES roles (role_id) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- Inventory sections are lookup records, not medication or stock records.
CREATE TABLE IF NOT EXISTS stock_types (
  stock_type_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(50) NOT NULL,
  PRIMARY KEY (stock_type_id),
  UNIQUE KEY uq_stock_types_name (name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS categories (
  category_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  stock_type_id INT UNSIGNED NULL,
  name VARCHAR(100) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0,
  created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (category_id),
  UNIQUE KEY uq_category_by_section (stock_type_id, name),
  KEY idx_categories_active_order (stock_type_id, is_active, sort_order),
  CONSTRAINT fk_categories_stock_type FOREIGN KEY (stock_type_id)
    REFERENCES stock_types (stock_type_id) ON DELETE RESTRICT,
  CONSTRAINT fk_categories_created_by FOREIGN KEY (created_by)
    REFERENCES users (user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS inventory_units (
  unit_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  stock_type_id INT UNSIGNED NOT NULL,
  unit_name VARCHAR(50) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0,
  created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (unit_id),
  UNIQUE KEY uq_inventory_unit (stock_type_id, unit_name),
  KEY idx_inventory_units_active_order (stock_type_id, is_active, sort_order),
  CONSTRAINT fk_inventory_units_stock_type FOREIGN KEY (stock_type_id)
    REFERENCES stock_types (stock_type_id) ON DELETE RESTRICT,
  CONSTRAINT fk_inventory_units_created_by FOREIGN KEY (created_by)
    REFERENCES users (user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS items (
  item_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  stock_type_id INT UNSIGNED NOT NULL,
  category_id INT UNSIGNED NULL,
  item_name VARCHAR(255) NOT NULL,
  stock_no VARCHAR(80) NULL,
  unit_id INT UNSIGNED NULL,
  unit_of_measure VARCHAR(50) NOT NULL DEFAULT '',
  reorder_point DECIMAL(14,3) NOT NULL DEFAULT 0,
  unit_price DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  dpri_price DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  other_category VARCHAR(100) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by INT UNSIGNED NULL,
  updated_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (item_id),
  UNIQUE KEY uq_item_stock_no_by_type (stock_type_id, stock_no),
  KEY idx_items_section_name (stock_type_id, item_name),
  KEY idx_items_category (category_id),
  KEY idx_items_unit (unit_id),
  CONSTRAINT fk_items_stock_type FOREIGN KEY (stock_type_id)
    REFERENCES stock_types (stock_type_id) ON DELETE RESTRICT,
  CONSTRAINT fk_items_category FOREIGN KEY (category_id)
    REFERENCES categories (category_id) ON DELETE RESTRICT,
  CONSTRAINT fk_items_unit FOREIGN KEY (unit_id)
    REFERENCES inventory_units (unit_id) ON DELETE RESTRICT,
  CONSTRAINT fk_items_created_by FOREIGN KEY (created_by)
    REFERENCES users (user_id) ON DELETE SET NULL,
  CONSTRAINT fk_items_updated_by FOREIGN KEY (updated_by)
    REFERENCES users (user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Each lot/expiry is stored separately so stock can be counted and traced by batch.
CREATE TABLE IF NOT EXISTS item_lots (
  lot_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  item_id INT UNSIGNED NOT NULL,
  lot_number VARCHAR(100) NULL,
  expiry_date DATE NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (lot_id),
  UNIQUE KEY uq_item_lot_identity (lot_id, item_id),
  KEY idx_item_lots_item_expiry (item_id, expiry_date),
  KEY idx_item_lots_number (item_id, lot_number),
  CONSTRAINT fk_item_lots_item FOREIGN KEY (item_id)
    REFERENCES items (item_id) ON DELETE RESTRICT,
  CONSTRAINT fk_item_lots_created_by FOREIGN KEY (created_by)
    REFERENCES users (user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Opening stock snapshots; later balances are opening stock plus posted movements.
CREATE TABLE IF NOT EXISTS monthly_balances (
  lot_id INT UNSIGNED NOT NULL,
  year SMALLINT UNSIGNED NOT NULL,
  month TINYINT UNSIGNED NOT NULL,
  beginning_balance DECIMAL(14,3) NOT NULL DEFAULT 0,
  recorded_by INT UNSIGNED NULL,
  recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (lot_id, year, month),
  CONSTRAINT fk_monthly_balances_lot FOREIGN KEY (lot_id)
    REFERENCES item_lots (lot_id) ON DELETE RESTRICT,
  CONSTRAINT fk_monthly_balances_user FOREIGN KEY (recorded_by)
    REFERENCES users (user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Preserve when a lot was retired so earlier monthly stock cards remain visible.
CREATE TABLE IF NOT EXISTS item_lot_retirements (
  lot_id INT UNSIGNED NOT NULL,
  retired_year SMALLINT UNSIGNED NOT NULL,
  retired_month TINYINT UNSIGNED NOT NULL,
  retired_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (lot_id),
  CONSTRAINT fk_lot_retirement_lot FOREIGN KEY (lot_id)
    REFERENCES item_lots (lot_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- This is the source of truth for stock in/out, stock cards, consumption, and activity.
CREATE TABLE IF NOT EXISTS stock_movements (
  movement_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  lot_id INT UNSIGNED NOT NULL,
  movement_type ENUM('in', 'out', 'adjustment_in', 'adjustment_out') NOT NULL,
  movement_date DATE NOT NULL,
  quantity DECIMAL(14,3) NOT NULL,
  counterparty VARCHAR(150) NULL,
  reference VARCHAR(100) NULL,
  remarks TEXT NULL,
  days_to_consume VARCHAR(50) NULL,
  recorded_by INT UNSIGNED NOT NULL,
  reverses_movement_id BIGINT UNSIGNED NULL,
  voided_at DATETIME NULL,
  voided_by INT UNSIGNED NULL,
  void_reason VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (movement_id),
  KEY idx_movements_lot_date (lot_id, movement_date, movement_id),
  KEY idx_movements_date_type (movement_date, movement_type),
  KEY idx_movements_recorded_by (recorded_by),
  KEY idx_movements_reversal (reverses_movement_id),
  KEY idx_movements_voided_by (voided_by),
  CONSTRAINT fk_movements_lot FOREIGN KEY (lot_id)
    REFERENCES item_lots (lot_id) ON DELETE RESTRICT,
  CONSTRAINT fk_movements_recorded_by FOREIGN KEY (recorded_by)
    REFERENCES users (user_id) ON DELETE RESTRICT,
  CONSTRAINT fk_movements_reverses FOREIGN KEY (reverses_movement_id)
    REFERENCES stock_movements (movement_id) ON DELETE RESTRICT,
  CONSTRAINT fk_movements_voided_by FOREIGN KEY (voided_by)
    REFERENCES users (user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Annual monthly-consumption values imported from the E-STOCK summary sheet.
-- Kept separate from movements so historical summary imports do not alter stock balances.
CREATE TABLE IF NOT EXISTS monthly_consumption_snapshots (
  item_id INT UNSIGNED NOT NULL,
  year SMALLINT UNSIGNED NOT NULL,
  month TINYINT UNSIGNED NOT NULL,
  quantity DECIMAL(14,3) NOT NULL DEFAULT 0,
  dpri_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  source_name VARCHAR(255) NOT NULL,
  updated_by INT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (item_id, year, month),
  CONSTRAINT fk_monthly_consumption_item FOREIGN KEY (item_id)
    REFERENCES items (item_id) ON DELETE CASCADE,
  CONSTRAINT fk_monthly_consumption_user FOREIGN KEY (updated_by)
    REFERENCES users (user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Preserve every row in an imported annual summary, including report-only rows
-- that do not have a matching live inventory item. These rows never create
-- stock movements or inventory items.
CREATE TABLE IF NOT EXISTS monthly_consumption_import_rows (
  section_name VARCHAR(20) NOT NULL,
  year SMALLINT UNSIGNED NOT NULL,
  month TINYINT UNSIGNED NOT NULL,
  stock_no VARCHAR(50) NOT NULL DEFAULT '',
  item_name VARCHAR(255) NOT NULL,
  quantity DECIMAL(14,3) NOT NULL DEFAULT 0,
  dpri_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  source_name VARCHAR(255) NOT NULL,
  updated_by INT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (section_name, year, month, stock_no, item_name),
  CONSTRAINT fk_consumption_import_user FOREIGN KEY (updated_by)
    REFERENCES users (user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS physical_counts (
  count_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  stock_type_id INT UNSIGNED NOT NULL,
  count_date DATE NOT NULL,
  accountable_officer VARCHAR(150) NULL,
  status ENUM('draft', 'submitted', 'approved') NOT NULL DEFAULT 'draft',
  counted_by INT UNSIGNED NOT NULL,
  reviewed_by INT UNSIGNED NULL,
  approved_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (count_id),
  KEY idx_physical_counts_section_date (stock_type_id, count_date),
  KEY idx_physical_counts_status (status),
  CONSTRAINT fk_physical_counts_stock_type FOREIGN KEY (stock_type_id)
    REFERENCES stock_types (stock_type_id) ON DELETE RESTRICT,
  CONSTRAINT fk_physical_counts_counted_by FOREIGN KEY (counted_by)
    REFERENCES users (user_id) ON DELETE RESTRICT,
  CONSTRAINT fk_physical_counts_reviewed_by FOREIGN KEY (reviewed_by)
    REFERENCES users (user_id) ON DELETE SET NULL,
  CONSTRAINT fk_physical_counts_approved_by FOREIGN KEY (approved_by)
    REFERENCES users (user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS physical_count_items (
  count_item_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  count_id BIGINT UNSIGNED NOT NULL,
  lot_id INT UNSIGNED NOT NULL,
  balance_per_card DECIMAL(14,3) NOT NULL,
  on_hand_per_count DECIMAL(14,3) NOT NULL,
  unit_price_snapshot DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  remarks TEXT NULL,
  PRIMARY KEY (count_item_id),
  UNIQUE KEY uq_count_lot (count_id, lot_id),
  CONSTRAINT fk_count_items_count FOREIGN KEY (count_id)
    REFERENCES physical_counts (count_id) ON DELETE RESTRICT,
  CONSTRAINT fk_count_items_lot FOREIGN KEY (lot_id)
    REFERENCES item_lots (lot_id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS audit_logs (
  log_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT UNSIGNED NULL,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id BIGINT UNSIGNED NULL,
  before_data JSON NULL,
  after_data JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (log_id),
  KEY idx_audit_user_date (user_id, created_at),
  KEY idx_audit_entity (entity_type, entity_id),
  CONSTRAINT fk_audit_logs_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

INSERT INTO roles (role_name)
VALUES ('admin'), ('pharmacist')
ON DUPLICATE KEY UPDATE role_name = VALUES(role_name);

INSERT INTO stock_types (name)
VALUES ('Regular'), ('Donation'), ('MHMAP')
ON DUPLICATE KEY UPDATE name = VALUES(name);
