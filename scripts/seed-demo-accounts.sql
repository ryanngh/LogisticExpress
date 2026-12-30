-- =============================================================================
-- scripts/seed-demo-accounts.sql
-- Hardcoded standalone SQL script for demo/test accounts across all 5 official roles.
-- Password for all 17 demo accounts: "123456" (stored as {bcrypt} hash).
-- Idempotent (ON CONFLICT DO NOTHING) - safe to re-run without creating duplicates.
-- Usage (UTF-8 safe on Windows & Linux/macOS):
--   docker cp scripts/seed-demo-accounts.sql logistic-postgres:/tmp/seed-demo-accounts.sql
--   docker exec logistic-postgres psql -v ON_ERROR_STOP=1 -U postgres -d logistic_express -f /tmp/seed-demo-accounts.sql
--   docker exec logistic-postgres rm -f /tmp/seed-demo-accounts.sql
-- =============================================================================

SET client_encoding = 'UTF8';

BEGIN;

INSERT INTO users (id, username, email, status, email_verified_at)
VALUES
    ('31000000-0000-0000-0000-000000000001', 'ryan_admin',         'ryan.huuhuynh@admin.com',         'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000002', 'ryan_dispatcher',    'ryan.huuhuynh@dispatcher.com',    'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000003', 'ryan_accountant',    'ryan.huuhuynh@accountant.com',    'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000004', 'ryan_shipper',       'ryan.huuhuynh@shipper.com',       'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000005', 'ryan_shop',          'ryan.huuhuynh@shop.com',          'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000006', 'ryan_shipper_sg2',   'ryan.huuhuynh.sg2@shipper.com',   'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000007', 'ryan_shipper_td',    'ryan.huuhuynh.td@shipper.com',    'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000008', 'ryan_shipper_hn',    'ryan.huuhuynh.hn@shipper.com',    'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000009', 'ryan_dispatcher_hn', 'ryan.huuhuynh.hn@dispatcher.com', 'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000010', 'ryan_dispatcher_td', 'ryan.huuhuynh.td@dispatcher.com', 'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000011', 'ryan_dispatcher_hsg', 'ryan.huuhuynh.hsg@dispatcher.com', 'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000012', 'ryan_dispatcher_hhn', 'ryan.huuhuynh.hhn@dispatcher.com', 'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000013', 'ryan_dispatcher_hdn', 'ryan.huuhuynh.hdn@dispatcher.com', 'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000014', 'ryan_accountant_sg1', 'ryan.huuhuynh.sg1@accountant.com', 'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000015', 'ryan_accountant_td',  'ryan.huuhuynh.td@accountant.com',  'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000016', 'ryan_accountant_hn',       'ryan.huuhuynh.hn@accountant.com',       'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000017', 'ryan_accountant_central2', 'ryan.huuhuynh.central2@accountant.com', 'ACTIVE', now())
ON CONFLICT DO NOTHING;

INSERT INTO user_credentials (user_id, password_hash, must_change_password, failed_login_count)
SELECT u.id, '{bcrypt}$2a$10$YOuhvRZV9x4ckVVm8UoU5eGjkbdf6QWcs9oCUO8MqKzyEkTrrI.de', FALSE, 0
FROM users u
WHERE u.email IN (
    'ryan.huuhuynh@admin.com',
    'ryan.huuhuynh@dispatcher.com',
    'ryan.huuhuynh@accountant.com',
    'ryan.huuhuynh@shipper.com',
    'ryan.huuhuynh@shop.com',
    'ryan.huuhuynh.sg2@shipper.com',
    'ryan.huuhuynh.td@shipper.com',
    'ryan.huuhuynh.hn@shipper.com',
    'ryan.huuhuynh.hn@dispatcher.com',
    'ryan.huuhuynh.td@dispatcher.com',
    'ryan.huuhuynh.hsg@dispatcher.com',
    'ryan.huuhuynh.hhn@dispatcher.com',
    'ryan.huuhuynh.hdn@dispatcher.com',
    'ryan.huuhuynh.sg1@accountant.com',
    'ryan.huuhuynh.td@accountant.com',
    'ryan.huuhuynh.hn@accountant.com',
    'ryan.huuhuynh.central2@accountant.com'
)
ON CONFLICT DO NOTHING;

INSERT INTO user_profile (user_id, full_name, phone)
SELECT u.id, v.full_name, v.phone
FROM (
    VALUES
        ('ryan.huuhuynh@admin.com',         'Ryan Huu Huynh (Admin)',            '0901000001'),
        ('ryan.huuhuynh@dispatcher.com',    'Ryan Huu Huynh (Điều phối Q1)',     '0901000002'),
        ('ryan.huuhuynh@accountant.com',    'Ryan Huu Huynh (Kế toán Trung tâm)', '0901000003'),
        ('ryan.huuhuynh@shipper.com',       'Ryan Huu Huynh (Shipper Q1)',       '0901000004'),
        ('ryan.huuhuynh@shop.com',          'Ryan Huu Huynh (Shop)',             '0901000005'),
        ('ryan.huuhuynh.sg2@shipper.com',   'Ryan Shipper Sài Gòn 2',            '0901000006'),
        ('ryan.huuhuynh.td@shipper.com',    'Ryan Shipper Thủ Đức',              '0901000007'),
        ('ryan.huuhuynh.hn@shipper.com',    'Ryan Shipper Cầu Giấy HN',          '0901000008'),
        ('ryan.huuhuynh.hn@dispatcher.com', 'Ryan Điều phối Cầu Giấy HN',        '0901000009'),
        ('ryan.huuhuynh.td@dispatcher.com', 'Ryan Điều phối Thủ Đức',            '0901000010'),
        ('ryan.huuhuynh.hsg@dispatcher.com','Ryan Điều phối Hub Vùng Sài Gòn',   '0901000011'),
        ('ryan.huuhuynh.hhn@dispatcher.com','Ryan Điều phối Hub Vùng Hà Nội',    '0901000012'),
        ('ryan.huuhuynh.hdn@dispatcher.com','Ryan Điều phối Hub Vùng Đà Nẵng',   '0901000013'),
        ('ryan.huuhuynh.sg1@accountant.com','Ryan Thu ngân Bưu cục Sài Gòn Q1',  '0901000014'),
        ('ryan.huuhuynh.td@accountant.com', 'Ryan Thu ngân Bưu cục Thủ Đức',     '0901000015'),
        ('ryan.huuhuynh.hn@accountant.com',       'Ryan Thu ngân Bưu cục Cầu Giấy HN',   '0901000016'),
        ('ryan.huuhuynh.central2@accountant.com', 'Ryan Huu Huynh (Kế toán Trung tâm 2)','0901000017')
) AS v(email, full_name, phone)
JOIN users u ON u.email = v.email
ON CONFLICT (user_id) DO UPDATE
    SET full_name = EXCLUDED.full_name,
        phone = EXCLUDED.phone,
        updated_at = now();

INSERT INTO user_app_roles (user_id, role)
SELECT u.id, v.role
FROM (
    VALUES
        ('ryan.huuhuynh@admin.com',         'ROLE_ADMIN'),
        ('ryan.huuhuynh@dispatcher.com',    'ROLE_DISPATCHER'),
        ('ryan.huuhuynh@accountant.com',    'ROLE_ACCOUNTANT'),
        ('ryan.huuhuynh@shipper.com',       'ROLE_SHIPPER'),
        ('ryan.huuhuynh@shop.com',          'ROLE_SHOP'),
        ('ryan.huuhuynh.sg2@shipper.com',   'ROLE_SHIPPER'),
        ('ryan.huuhuynh.td@shipper.com',    'ROLE_SHIPPER'),
        ('ryan.huuhuynh.hn@shipper.com',    'ROLE_SHIPPER'),
        ('ryan.huuhuynh.hn@dispatcher.com', 'ROLE_DISPATCHER'),
        ('ryan.huuhuynh.td@dispatcher.com', 'ROLE_DISPATCHER'),
        ('ryan.huuhuynh.hsg@dispatcher.com','ROLE_DISPATCHER'),
        ('ryan.huuhuynh.hhn@dispatcher.com','ROLE_DISPATCHER'),
        ('ryan.huuhuynh.hdn@dispatcher.com','ROLE_DISPATCHER'),
        ('ryan.huuhuynh.sg1@accountant.com','ROLE_ACCOUNTANT'),
        ('ryan.huuhuynh.td@accountant.com', 'ROLE_ACCOUNTANT'),
        ('ryan.huuhuynh.hn@accountant.com',       'ROLE_ACCOUNTANT'),
        ('ryan.huuhuynh.central2@accountant.com', 'ROLE_ACCOUNTANT')
) AS v(email, role)
JOIN users u ON u.email = v.email
ON CONFLICT DO NOTHING;

INSERT INTO shop_profiles (user_id, shop_name, pickup_address_id, bank_name, bank_account_no, bank_account_holder, debt_balance)
SELECT
    u.id,
    'Ryan Express Shop HCM',
    (SELECT a.id FROM addresses a WHERE a.id = '40000000-0000-0000-0000-000000000001'),
    'Vietcombank',
    '0071001234567',
    'RYAN HUU HUYNH',
    0.00
FROM users u
WHERE u.email = 'ryan.huuhuynh@shop.com'
ON CONFLICT DO NOTHING;

INSERT INTO staff_profiles (user_id, hub_id, finance_scope, employee_code, vehicle_plate, max_capacity_gram, max_orders_per_shift)
SELECT u.id, h.id, v.finance_scope, v.employee_code, v.vehicle_plate, v.max_capacity_gram, v.max_orders_per_shift
FROM (
    VALUES
        ('ryan.huuhuynh@dispatcher.com',    'BC-SG-Q1',   NULL,      'RYAN-DSP-SG1', NULL,          NULL, NULL),
        ('ryan.huuhuynh@accountant.com',          NULL,         'CENTRAL', 'RYAN-ACC-001', NULL,          NULL, NULL),
        ('ryan.huuhuynh.central2@accountant.com', NULL,         'CENTRAL', 'RYAN-ACC-002', NULL,          NULL, NULL),
        ('ryan.huuhuynh.sg1@accountant.com','BC-SG-Q1',   'HUB',     'RYAN-ACC-SG1', NULL,          NULL, NULL),
        ('ryan.huuhuynh.td@accountant.com', 'BC-SG-TD',   'HUB',     'RYAN-ACC-TD1', NULL,          NULL, NULL),
        ('ryan.huuhuynh.hn@accountant.com', 'BC-HN-CG',   'HUB',     'RYAN-ACC-HN1', NULL,          NULL, NULL),
        ('ryan.huuhuynh@shipper.com',       'BC-SG-Q1',   NULL,      'RYAN-SHP-SG1', '59X3-888.01', 50000, 30),
        ('ryan.huuhuynh.sg2@shipper.com',   'BC-SG-Q1',   NULL,      'RYAN-SHP-SG2', '59X3-888.02', 60000, 30),
        ('ryan.huuhuynh.td@shipper.com',    'BC-SG-TD',   NULL,      'RYAN-SHP-TD1', '59X3-888.03', 50000, 30),
        ('ryan.huuhuynh.hn@shipper.com',    'BC-HN-CG',   NULL,      'RYAN-SHP-HN1', '29D1-888.01', 50000, 30),
        ('ryan.huuhuynh.hn@dispatcher.com', 'BC-HN-CG',   NULL,      'RYAN-DSP-HN1', NULL,          NULL, NULL),
        ('ryan.huuhuynh.td@dispatcher.com', 'BC-SG-TD',   NULL,      'RYAN-DSP-TD1', NULL,          NULL, NULL),
        ('ryan.huuhuynh.hsg@dispatcher.com','HUB-SG-REG', NULL,      'RYAN-DSP-HSG', NULL,          NULL, NULL),
        ('ryan.huuhuynh.hhn@dispatcher.com','HUB-HN-REG', NULL,      'RYAN-DSP-HHN', NULL,          NULL, NULL),
        ('ryan.huuhuynh.hdn@dispatcher.com','HUB-DN-REG', NULL,      'RYAN-DSP-HDN', NULL,          NULL, NULL)
) AS v(email, hub_code, finance_scope, employee_code, vehicle_plate, max_capacity_gram, max_orders_per_shift)
JOIN users u ON u.email = v.email
LEFT JOIN hubs h ON h.code = v.hub_code
ON CONFLICT (user_id) DO UPDATE
    SET hub_id = EXCLUDED.hub_id,
        finance_scope = EXCLUDED.finance_scope,
        updated_at = now();

COMMIT;
