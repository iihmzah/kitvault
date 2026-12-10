-- KitVault database schema (design spec section 6)
-- Runs on MariaDB 10.4+ (XAMPP) and MySQL 8.
--   * No CHECK constraints are relied on (MariaDB 10.4 / older MySQL differ); the app validates.
--   * JSON data is stored in LONGTEXT columns holding JSON strings.
--   * utf8mb4 everywhere so Arabic text and emoji are stored correctly.
-- Legend in comments: [HASH] bcrypt, [ENC] AES-256-GCM "v1:iv:tag:ct", [TOKEN-HASH] SHA-256 of a token.
--
-- WARNING: this script DROPS and recreates every table. Use it only to (re)initialise a database.

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS mail_outbox;
DROP TABLE IF EXISTS security_logs;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS payments;
DROP TABLE IF EXISTS order_items;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS cart_items;
DROP TABLE IF EXISTS product_variants;
DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS email_tokens;
DROP TABLE IF EXISTS addresses;
DROP TABLE IF EXISTS users;

SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id                  INT UNSIGNED NOT NULL AUTO_INCREMENT,
  -- Plaintext (lower-cased by the app) because login must look users up by email.
  -- UNIQUE stops two accounts sharing one email.
  email               VARCHAR(254) NOT NULL,
  -- [HASH] bcrypt cost 12, salt embedded in the hash. The real password is never stored.
  password_hash       CHAR(60)     NOT NULL,
  full_name           VARCHAR(100) NOT NULL,
  -- [ENC] personal data encrypted at rest: a stolen DB dump does not reveal phone numbers.
  phone_enc           VARCHAR(255) NULL,
  -- Role drives server-side access control (requireRole('admin')).
  role                ENUM('user','admin') NOT NULL DEFAULT 'user',
  -- Admin can deactivate an account; checked on every request.
  is_active           TINYINT(1)   NOT NULL DEFAULT 1,
  -- Users cannot log in until they verify their email.
  is_verified         TINYINT(1)   NOT NULL DEFAULT 0,
  -- Set by the suspicious-activity detector; shown on the admin dashboard.
  is_flagged          TINYINT(1)   NOT NULL DEFAULT 0,
  flag_reason         VARCHAR(255) NULL,
  -- Brute-force protection: consecutive failures and lockout end time.
  failed_login_count  INT UNSIGNED NOT NULL DEFAULT 0,
  locked_until        DATETIME     NULL,
  last_login_at       DATETIME     NULL,
  last_login_ip       VARCHAR(45)  NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email),
  KEY ix_users_flagged (is_flagged)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- addresses (one default address per user)
-- ---------------------------------------------------------------------------
CREATE TABLE addresses (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     INT UNSIGNED NOT NULL,
  -- [ENC] street, city and postal code are personal data, encrypted at rest.
  line1_enc   TEXT         NOT NULL,
  city_enc    VARCHAR(512) NOT NULL,
  country     VARCHAR(64)  NOT NULL,
  postal_enc  VARCHAR(255) NULL,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_addresses_user (user_id),
  CONSTRAINT fk_addresses_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- email_tokens (email verification links)
-- ---------------------------------------------------------------------------
CREATE TABLE email_tokens (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     INT UNSIGNED NOT NULL,
  -- [TOKEN-HASH] only the SHA-256 of the token is stored: someone reading the DB
  -- cannot use the hash to verify an account; only the emailed raw token works.
  token_hash  CHAR(64)     NOT NULL,
  purpose     ENUM('verify') NOT NULL DEFAULT 'verify',
  -- Tokens expire (24 h) and are single-use (used_at) to limit replay.
  expires_at  DATETIME     NOT NULL,
  used_at     DATETIME     NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_email_tokens_hash (token_hash),
  KEY ix_email_tokens_user (user_id),
  CONSTRAINT fk_email_tokens_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- products and size variants
-- ---------------------------------------------------------------------------
CREATE TABLE products (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name         VARCHAR(150) NOT NULL,
  slug         VARCHAR(160) NOT NULL,
  sport        ENUM('football','basketball') NOT NULL,
  category     ENUM('jersey','shorts','socks','ball','scarf','accessory') NOT NULL,
  club         VARCHAR(100) NULL,
  league       VARCHAR(100) NULL,
  season       VARCHAR(9)   NULL,
  era          ENUM('current','vintage') NOT NULL,
  kit_type     ENUM('home','away','third','gk','other') NOT NULL DEFAULT 'other',
  -- Plain text only (never rendered as HTML) - part of the XSS defence.
  description  TEXT         NULL,
  -- Money as exact DECIMAL, never FLOAT, so totals are not rounded wrongly. JOD.
  price        DECIMAL(10,2) NOT NULL,
  image_path   VARCHAR(255) NULL,
  -- "Delete" = is_active 0 (soft delete) so past orders keep their history.
  is_active    TINYINT(1)   NOT NULL DEFAULT 1,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_products_slug (slug),
  KEY ix_products_active_sport (is_active, sport),
  KEY ix_products_active_era (is_active, era),
  KEY ix_products_club (club),
  KEY ix_products_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE product_variants (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  product_id  INT UNSIGNED NOT NULL,
  size        ENUM('XS','S','M','L','XL','XXL','ONE') NOT NULL,
  -- UNSIGNED: stock can never go below 0 (strict mode rejects it), backing up the
  -- app-level check during checkout.
  stock       INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_variants_product_size (product_id, size),
  CONSTRAINT fk_variants_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- cart_items (server-side cart, login required)
-- ---------------------------------------------------------------------------
CREATE TABLE cart_items (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  -- Every cart query filters by user_id, preventing one user touching another's cart (IDOR).
  user_id     INT UNSIGNED NOT NULL,
  variant_id  INT UNSIGNED NOT NULL,
  -- No price column on purpose: prices are always read from products, so a client
  -- cannot tamper with the price.
  quantity    TINYINT UNSIGNED NOT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_cart_user_variant (user_id, variant_id),
  KEY ix_cart_variant (variant_id),
  CONSTRAINT fk_cart_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_cart_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- orders, order items, payments
-- ---------------------------------------------------------------------------
CREATE TABLE orders (
  id                INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id           INT UNSIGNED NOT NULL,
  -- Random "KV-XXXXXXXXXX", not the sequential id, so order numbers cannot be guessed.
  order_number      CHAR(13)     NOT NULL,
  status            ENUM('paid','cancelled') NOT NULL DEFAULT 'paid',
  subtotal          DECIMAL(10,2) NOT NULL,
  shipping          DECIMAL(10,2) NOT NULL,
  total             DECIMAL(10,2) NOT NULL,
  ship_name         VARCHAR(100) NOT NULL,
  -- [ENC] delivery phone and address are personal data.
  ship_phone_enc    VARCHAR(255) NOT NULL,
  ship_address_enc  TEXT         NOT NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_orders_number (order_number),
  KEY ix_orders_user_created (user_id, created_at),
  -- RESTRICT: an order (financial record) must never disappear with its user.
  CONSTRAINT fk_orders_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE order_items (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id      INT UNSIGNED NOT NULL,
  variant_id    INT UNSIGNED NOT NULL,
  -- Snapshot of name, size and price at purchase time: later product edits do not
  -- rewrite history (integrity).
  product_name  VARCHAR(150) NOT NULL,
  size          VARCHAR(4)   NOT NULL,
  unit_price    DECIMAL(10,2) NOT NULL,
  quantity      TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  KEY ix_order_items_order (order_id),
  KEY ix_order_items_variant (variant_id),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE,
  CONSTRAINT fk_order_items_variant FOREIGN KEY (variant_id) REFERENCES product_variants (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Simulated payments. By design there is NO column for the full card number,
-- CVV or expiry date: data that is never stored cannot be stolen (PCI-DSS principle).
CREATE TABLE payments (
  id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id        INT UNSIGNED NOT NULL,
  provider        VARCHAR(20)  NOT NULL DEFAULT 'simulated',
  -- Random reference standing in for a real gateway's token.
  sim_token       VARCHAR(64)  NOT NULL,
  card_brand      VARCHAR(20)  NOT NULL,
  -- [ENC] even the last 4 digits and cardholder name are encrypted at rest.
  card_last4_enc  VARCHAR(255) NOT NULL,
  cardholder_enc  VARCHAR(512) NOT NULL,
  status          ENUM('approved','declined') NOT NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_payments_order (order_id),
  UNIQUE KEY uq_payments_token (sim_token),
  CONSTRAINT fk_payments_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- sessions (express-mysql-session store layout)
-- ---------------------------------------------------------------------------
-- Server-side sessions: logout, password change and admin deactivation take effect
-- immediately by deleting rows here (unlike JWTs, which stay valid until they expire).
CREATE TABLE sessions (
  session_id  VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  expires     INT UNSIGNED NOT NULL,
  data        MEDIUMTEXT   CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  PRIMARY KEY (session_id),
  KEY ix_sessions_expires (expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- security_logs (audit trail + input for the suspicious-activity detector)
-- ---------------------------------------------------------------------------
-- Never contains passwords, tokens, session ids or card data (enforced by the logger).
CREATE TABLE security_logs (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  -- LOGIN_SUCCESS, LOGIN_FAILED, ACCOUNT_LOCKED, LOGOUT, PASSWORD_CHANGED, CSRF_REJECTED,
  -- ACCESS_DENIED, RATE_LIMITED, VALIDATION_REJECTED, SUSPICIOUS_FLAGGED, ADMIN_ACTION, ORDER_PLACED
  event_type      VARCHAR(40)  NOT NULL,
  severity        ENUM('info','warning','critical') NOT NULL DEFAULT 'info',
  user_id         INT UNSIGNED NULL,
  -- Which admin performed an ADMIN_ACTION (non-repudiation).
  actor_admin_id  INT UNSIGNED NULL,
  ip              VARCHAR(45)  NULL,
  user_agent      VARCHAR(255) NULL,
  -- JSON string (LONGTEXT for MariaDB 10.4 / MySQL 8 compatibility).
  details         LONGTEXT     NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  -- Indexes support the detector's "N events in the last X minutes" queries
  -- and the admin log filters.
  KEY ix_logs_type_created (event_type, created_at),
  KEY ix_logs_severity_created (severity, created_at),
  KEY ix_logs_user_created (user_id, created_at),
  KEY ix_logs_ip_created (ip, created_at),
  CONSTRAINT fk_logs_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_logs_admin FOREIGN KEY (actor_admin_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- mail_outbox (development "email": messages are stored here instead of sent)
-- ---------------------------------------------------------------------------
CREATE TABLE mail_outbox (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  to_email    VARCHAR(254) NOT NULL,
  subject     VARCHAR(255) NOT NULL,
  body_html   MEDIUMTEXT   NOT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_outbox_to (to_email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
