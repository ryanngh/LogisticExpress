-- =============================================================================
-- scripts/seed-demo-accounts.sql
-- Complete, self-healing, idempotent demo seed for Logistic Express (V1 - V18).
-- Seeds:
--   1. 20 demo accounts across all 5 official roles (password: "123456")
--   2. 14 demo addresses (VERIFIED + MANUAL_REVIEW_QUEUE + SUGGESTED)
--   3. Hub-and-Spoke network (3 REGIONAL_HUB parents + 5 LOCAL_POST_OFFICE children)
--   4. Ward-to-local-hub assignments (respects V11 local-hub-only trigger)
--   5. Shop profiles (2 shops) & Staff profiles (17 staff linked to hubs / CENTRAL)
--   6. Service types (STANDARD, EXPRESS) & Rate cards (1 historical + 6 active)
--   7. 17 demo shipments covering all lifecycle states + H4 rescue + B9/C3 incoming
--   8. Chronological tracking_events (append-only)
--   9. Hub-and-Spoke Linehaul (2 trips, 2 manifests, 2 manifest_items)
--  10. VRPTW optimization_batches, 3 dispatch_routes, 5 delivery_stops (V15/V18)
--  11. COD ledger: shift_handovers, shift_handover_items (V14),
--      Maker-Checker settlement_batches (V16), settlement_batch_items, cod_transactions
--  12. Privacy data_access_audit_logs & PII-free outbox_events
--
-- Prerequisites: Flyway migrations V1 - V18 already applied (V9 provides 34 provinces,
-- 3,321 wards, and 10,598 legacy administrative mappings).
--
-- Usage (UTF-8 safe on Windows & Linux/macOS):
--   docker cp scripts/seed-demo-accounts.sql logistic-postgres:/tmp/seed-demo-accounts.sql
--   docker exec logistic-postgres psql -v ON_ERROR_STOP=1 -U postgres -d logistic_express -f /tmp/seed-demo-accounts.sql
--   docker exec logistic-postgres rm -f /tmp/seed-demo-accounts.sql
-- =============================================================================

SET client_encoding = 'UTF8';

BEGIN;

-- =============================================================================
-- 1. DEMO USERS (20 accounts across all 5 official roles, password = "123456")
-- =============================================================================
INSERT INTO users (id, username, email, status, email_verified_at)
VALUES
    ('31000000-0000-0000-0000-000000000001', 'ryan_admin',               'ryan.huuhuynh@admin.com',               'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000002', 'ryan_dispatcher',          'ryan.huuhuynh@dispatcher.com',          'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000003', 'ryan_accountant',          'ryan.huuhuynh@accountant.com',          'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000004', 'ryan_shipper',             'ryan.huuhuynh@shipper.com',             'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000005', 'ryan_shop',                'ryan.huuhuynh@shop.com',                'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000006', 'ryan_shipper_sg2',         'ryan.huuhuynh.sg2@shipper.com',         'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000007', 'ryan_shipper_td',          'ryan.huuhuynh.td@shipper.com',          'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000008', 'ryan_shipper_hn',          'ryan.huuhuynh.hn@shipper.com',          'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000009', 'ryan_dispatcher_hn',       'ryan.huuhuynh.hn@dispatcher.com',       'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000010', 'ryan_dispatcher_td',       'ryan.huuhuynh.td@dispatcher.com',       'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000011', 'ryan_dispatcher_hsg',      'ryan.huuhuynh.hsg@dispatcher.com',      'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000012', 'ryan_dispatcher_hhn',      'ryan.huuhuynh.hhn@dispatcher.com',      'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000013', 'ryan_dispatcher_hdn',      'ryan.huuhuynh.hdn@dispatcher.com',      'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000014', 'ryan_accountant_sg1',      'ryan.huuhuynh.sg1@accountant.com',      'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000015', 'ryan_accountant_td',       'ryan.huuhuynh.td@accountant.com',       'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000016', 'ryan_accountant_hn',       'ryan.huuhuynh.hn@accountant.com',       'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000017', 'ryan_accountant_central2', 'ryan.huuhuynh.central2@accountant.com', 'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000018', 'ryan_shop_hn',             'ryan.huuhuynh.hn@shop.com',             'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000019', 'ryan_dispatcher_dn',       'ryan.huuhuynh.dn@dispatcher.com',       'ACTIVE', now()),
    ('31000000-0000-0000-0000-000000000020', 'ryan_shipper_dn',          'ryan.huuhuynh.dn@shipper.com',          'ACTIVE', now())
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
    'ryan.huuhuynh.central2@accountant.com',
    'ryan.huuhuynh.hn@shop.com',
    'ryan.huuhuynh.dn@dispatcher.com',
    'ryan.huuhuynh.dn@shipper.com'
)
ON CONFLICT DO NOTHING;

INSERT INTO user_profile (user_id, full_name, phone)
SELECT u.id, v.full_name, v.phone
FROM (
    VALUES
        ('ryan.huuhuynh@admin.com',               'Ryan Huu Huynh (Admin)',              '0901000001'),
        ('ryan.huuhuynh@dispatcher.com',          'Ryan Huu Huynh (Điều phối Q1)',       '0901000002'),
        ('ryan.huuhuynh@accountant.com',          'Ryan Huu Huynh (Kế toán Trung tâm)',  '0901000003'),
        ('ryan.huuhuynh@shipper.com',             'Ryan Huu Huynh (Shipper Q1)',         '0901000004'),
        ('ryan.huuhuynh@shop.com',                'Ryan Huu Huynh (Shop)',               '0901000005'),
        ('ryan.huuhuynh.sg2@shipper.com',         'Ryan Shipper Sài Gòn 2',              '0901000006'),
        ('ryan.huuhuynh.td@shipper.com',          'Ryan Shipper Thủ Đức',                '0901000007'),
        ('ryan.huuhuynh.hn@shipper.com',          'Ryan Shipper Cầu Giấy HN',            '0901000008'),
        ('ryan.huuhuynh.hn@dispatcher.com',       'Ryan Điều phối Cầu Giấy HN',          '0901000009'),
        ('ryan.huuhuynh.td@dispatcher.com',       'Ryan Điều phối Thủ Đức',              '0901000010'),
        ('ryan.huuhuynh.hsg@dispatcher.com',      'Ryan Điều phối Hub Vùng Sài Gòn',     '0901000011'),
        ('ryan.huuhuynh.hhn@dispatcher.com',      'Ryan Điều phối Hub Vùng Hà Nội',      '0901000012'),
        ('ryan.huuhuynh.hdn@dispatcher.com',      'Ryan Điều phối Hub Vùng Đà Nẵng',     '0901000013'),
        ('ryan.huuhuynh.sg1@accountant.com',      'Ryan Thu ngân Bưu cục Sài Gòn Q1',    '0901000014'),
        ('ryan.huuhuynh.td@accountant.com',       'Ryan Thu ngân Bưu cục Thủ Đức',       '0901000015'),
        ('ryan.huuhuynh.hn@accountant.com',       'Ryan Thu ngân Bưu cục Cầu Giấy HN',   '0901000016'),
        ('ryan.huuhuynh.central2@accountant.com', 'Ryan Huu Huynh (Kế toán Trung tâm 2)','0901000017'),
        ('ryan.huuhuynh.hn@shop.com',             'Ryan Express Shop Hà Nội',            '0901000018'),
        ('ryan.huuhuynh.dn@dispatcher.com',       'Ryan Điều phối Hải Châu ĐN',          '0901000019'),
        ('ryan.huuhuynh.dn@shipper.com',          'Ryan Shipper Hải Châu ĐN',            '0901000020')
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
        ('ryan.huuhuynh@admin.com',               'ROLE_ADMIN'),
        ('ryan.huuhuynh@dispatcher.com',          'ROLE_DISPATCHER'),
        ('ryan.huuhuynh@accountant.com',          'ROLE_ACCOUNTANT'),
        ('ryan.huuhuynh@shipper.com',             'ROLE_SHIPPER'),
        ('ryan.huuhuynh@shop.com',                'ROLE_SHOP'),
        ('ryan.huuhuynh.sg2@shipper.com',         'ROLE_SHIPPER'),
        ('ryan.huuhuynh.td@shipper.com',          'ROLE_SHIPPER'),
        ('ryan.huuhuynh.hn@shipper.com',          'ROLE_SHIPPER'),
        ('ryan.huuhuynh.hn@dispatcher.com',       'ROLE_DISPATCHER'),
        ('ryan.huuhuynh.td@dispatcher.com',       'ROLE_DISPATCHER'),
        ('ryan.huuhuynh.hsg@dispatcher.com',      'ROLE_DISPATCHER'),
        ('ryan.huuhuynh.hhn@dispatcher.com',      'ROLE_DISPATCHER'),
        ('ryan.huuhuynh.hdn@dispatcher.com',      'ROLE_DISPATCHER'),
        ('ryan.huuhuynh.sg1@accountant.com',      'ROLE_ACCOUNTANT'),
        ('ryan.huuhuynh.td@accountant.com',       'ROLE_ACCOUNTANT'),
        ('ryan.huuhuynh.hn@accountant.com',       'ROLE_ACCOUNTANT'),
        ('ryan.huuhuynh.central2@accountant.com', 'ROLE_ACCOUNTANT'),
        ('ryan.huuhuynh.hn@shop.com',             'ROLE_SHOP'),
        ('ryan.huuhuynh.dn@dispatcher.com',       'ROLE_DISPATCHER'),
        ('ryan.huuhuynh.dn@shipper.com',          'ROLE_SHIPPER')
) AS v(email, role)
JOIN users u ON u.email = v.email
ON CONFLICT DO NOTHING;

-- =============================================================================
-- 2. DEMO ADDRESSES (verified ward codes from V9 + queue/suggested examples)
-- =============================================================================
INSERT INTO addresses (
    id, raw_text, street_detail, legacy_district, legacy_ward,
    province_code, ward_code, lat, lng, match_score, normalization_status, verified_by
)
SELECT
    v.id::uuid, v.raw_text, v.street_detail, v.legacy_district, v.legacy_ward,
    v.province_code, v.ward_code, v.lat::numeric(9,6), v.lng::numeric(9,6),
    v.match_score::numeric(4,3), v.normalization_status,
    CASE WHEN v.normalization_status = 'VERIFIED' THEN admin_u.id ELSE NULL END
FROM (
    VALUES
        ('40000000-0000-0000-0000-000000000001', '128 Nguyễn Huệ, P. Bến Nghé, Q.1, TP.HCM',               '128 Nguyễn Huệ',        'Quận 1',              'Phường Bến Nghé',        '79', '26740', 10.774500, 106.703600, 0.990, 'VERIFIED'),
        ('40000000-0000-0000-0000-000000000002', '45 Lê Lợi, Phường Bến Thành, Quận 1, TP.HCM',             '45 Lê Lợi',             'Quận 1',              'Phường Bến Thành',       '79', '26743', 10.772800, 106.698900, 0.985, 'VERIFIED'),
        ('40000000-0000-0000-0000-000000000003', '210 Hai Bà Trưng, Phường Đa Kao, Quận 1, TP.HCM',         '210 Hai Bà Trưng',      'Quận 1',              'Phường Đa Kao',          '79', '26737', 10.788900, 106.691200, 0.960, 'VERIFIED'),
        ('40000000-0000-0000-0000-000000000004', '88 Pasteur, Phường Võ Thị Sáu, Quận 3, TP.HCM',           '88 Pasteur',            'Quận 3',              'Phường Võ Thị Sáu',      '79', '27139', 10.781200, 106.693100, 0.970, 'VERIFIED'),
        ('40000000-0000-0000-0000-000000000005', '52 Võ Văn Ngân, Phường Bình Thọ, TP. Thủ Đức, TP.HCM',    '52 Võ Văn Ngân',        'Thành phố Thủ Đức',   'Phường Bình Thọ',        '79', '26824', 10.850100, 106.758200, 0.980, 'VERIFIED'),
        ('40000000-0000-0000-0000-000000000006', '19 Phạm Văn Đồng, P. Hiệp Bình Chánh, TP. Thủ Đức, HCM',  '19 Phạm Văn Đồng',      'Thành phố Thủ Đức',   'Phường Hiệp Bình Chánh', '79', '26809', 10.839800, 106.726900, 0.950, 'VERIFIED'),
        ('40000000-0000-0000-0000-000000000007', '144 Xuân Thủy, P. Dịch Vọng Hậu, Q. Cầu Giấy, Hà Nội',    '144 Xuân Thủy',         'Quận Cầu Giấy',       'Phường Dịch Vọng Hậu',   '01', '00166', 21.036800, 105.782600, 0.975, 'VERIFIED'),
        ('40000000-0000-0000-0000-000000000008', '75 Hoàng Quốc Việt, P. Nghĩa Tân, Q. Cầu Giấy, Hà Nội',   '75 Hoàng Quốc Việt',    'Quận Cầu Giấy',       'Phường Nghĩa Tân',       '01', '00160', 21.046100, 105.792400, 0.965, 'VERIFIED'),
        ('40000000-0000-0000-0000-000000000009', '36 Bạch Đằng, P. Thạch Thang, Q. Hải Châu, Đà Nẵng',      '36 Bạch Đằng',          'Quận Hải Châu',       'Phường Thạch Thang',     '48', '20242', 16.071500, 108.224400, 0.980, 'VERIFIED'),
        ('40000000-0000-0000-0000-000000000010', '12 Đại lộ Hòa Bình, P. Tân An, Q. Ninh Kiều, Cần Thơ',    '12 Đại lộ Hòa Bình',    'Quận Ninh Kiều',      'Phường Tân An',          '92', '31135', 10.032900, 105.786200, 0.970, 'VERIFIED'),
        ('40000000-0000-0000-0000-000000000011', 'Khu phố 4, gần chợ cũ Thủ Đức, Sài Gòn',                  'Khu phố 4, gần chợ cũ', 'Thành phố Thủ Đức',   NULL,                     '79', NULL,    NULL,      NULL,       0.420, 'MANUAL_REVIEW_QUEUE'),
        ('40000000-0000-0000-0000-000000000012', '25 Nguyễn Trãi, P. Bến Thành cũ, Q1, HCM',                '25 Nguyễn Trãi',        'Quận 1',              'Phường Bến Thành',       '79', '26743', 10.772500, 106.698000, 0.780, 'SUGGESTED'),
        ('40000000-0000-0000-0000-000000000013', '68 Đồng Khởi, Phường Sài Gòn, TP.HCM',                    '68 Đồng Khởi',          NULL,                  NULL,                     '79', '26740', 10.776000, 106.701500, 0.990, 'VERIFIED'),
        ('40000000-0000-0000-0000-000000000014', '102 Điện Biên Phủ, Phường Tân Định, TP.HCM',              '102 Điện Biên Phủ',     NULL,                  NULL,                     '79', '26737', 10.783500, 106.695500, 0.985, 'VERIFIED')
) AS v(id, raw_text, street_detail, legacy_district, legacy_ward, province_code, ward_code, lat, lng, match_score, normalization_status)
LEFT JOIN users admin_u ON admin_u.email = 'ryan.huuhuynh@admin.com'
ON CONFLICT DO NOTHING;

-- =============================================================================
-- 3. HUB NETWORK (3 parent REGIONAL_HUB + 5 child LOCAL_POST_OFFICE)
-- =============================================================================
-- 3A. Parent Regional Hubs
INSERT INTO hubs (id, code, name, level, parent_hub_id, address_id, lat, lng)
VALUES
    ('10000000-0000-0000-0000-000000000001', 'HUB-SG-REG', 'Trung tâm Khai thác Miền Nam (HCM)',   'REGIONAL_HUB', NULL, NULL,                                   10.801200, 106.642500),
    ('10000000-0000-0000-0000-000000000004', 'HUB-HN-REG', 'Trung tâm Khai thác Miền Bắc (HN)',    'REGIONAL_HUB', NULL, NULL,                                   21.028511, 105.804817),
    ('10000000-0000-0000-0000-000000000006', 'HUB-DN-REG', 'Trung tâm Khai thác Miền Trung (ĐN)',  'REGIONAL_HUB', NULL, '40000000-0000-0000-0000-000000000009', 16.054407, 108.202167)
ON CONFLICT DO NOTHING;

-- 3B. Child Local Post Offices (parent_hub_id resolved by parent code)
INSERT INTO hubs (id, code, name, level, parent_hub_id, address_id, lat, lng)
SELECT v.id::uuid, v.code, v.name, 'LOCAL_POST_OFFICE', p.id, v.address_id::uuid, v.lat::numeric(9,6), v.lng::numeric(9,6)
FROM (
    VALUES
        ('10000000-0000-0000-0000-000000000002', 'BC-SG-Q1', 'Bưu cục Sài Gòn Trung tâm',  'HUB-SG-REG', '40000000-0000-0000-0000-000000000001', 10.776889, 106.700806),
        ('10000000-0000-0000-0000-000000000003', 'BC-SG-TD', 'Bưu cục Thủ Đức',            'HUB-SG-REG', '40000000-0000-0000-0000-000000000005', 10.849400, 106.753700),
        ('10000000-0000-0000-0000-000000000005', 'BC-HN-CG', 'Bưu cục Cầu Giấy',           'HUB-HN-REG', '40000000-0000-0000-0000-000000000007', 21.036237, 105.790583),
        ('10000000-0000-0000-0000-000000000007', 'BC-CT-NK', 'Bưu cục Cần Thơ Ninh Kiều',  'HUB-SG-REG', '40000000-0000-0000-0000-000000000010', 10.045162, 105.746857),
        ('10000000-0000-0000-0000-000000000008', 'BC-DN-HC', 'Bưu cục Hải Châu Đà Nẵng',   'HUB-DN-REG', '40000000-0000-0000-0000-000000000009', 16.071500, 108.224400)
) AS v(id, code, name, parent_code, address_id, lat, lng)
JOIN hubs p ON p.code = v.parent_code
ON CONFLICT DO NOTHING;

-- =============================================================================
-- 4. WARD -> LOCAL_POST_OFFICE ASSIGNMENTS (V11 trigger allows local hubs only)
-- =============================================================================
UPDATE wards w
SET assigned_hub_id = h.id
FROM (
    VALUES
        ('26740', 'BC-SG-Q1'),
        ('26743', 'BC-SG-Q1'),
        ('26737', 'BC-SG-Q1'),
        ('27139', 'BC-SG-Q1'),
        ('26824', 'BC-SG-TD'),
        ('26809', 'BC-SG-TD'),
        ('26800', 'BC-SG-TD'),
        ('00166', 'BC-HN-CG'),
        ('00160', 'BC-HN-CG'),
        ('00070', 'BC-HN-CG'),
        ('00004', 'BC-HN-CG'),
        ('20242', 'BC-DN-HC'),
        ('20263', 'BC-DN-HC'),
        ('20275', 'BC-DN-HC'),
        ('31135', 'BC-CT-NK')
) AS m(ward_code, hub_code)
JOIN hubs h ON h.code = m.hub_code AND h.level = 'LOCAL_POST_OFFICE'
WHERE w.code = m.ward_code
  AND w.assigned_hub_id IS NULL;

-- =============================================================================
-- 5. SHOP PROFILES & STAFF PROFILES (self-healing link to hubs & pickup address)
-- =============================================================================
INSERT INTO shop_profiles (user_id, shop_name, pickup_address_id, bank_name, bank_account_no, bank_account_holder, debt_balance)
SELECT u.id, v.shop_name, a.id, v.bank_name, v.bank_account_no, v.bank_account_holder, 0.00
FROM (
    VALUES
        ('ryan.huuhuynh@shop.com',    'Ryan Express Shop HCM',    '40000000-0000-0000-0000-000000000001', 'Vietcombank', '0071001234567', 'RYAN HUU HUYNH'),
        ('ryan.huuhuynh.hn@shop.com', 'Ryan Express Shop Hà Nội', '40000000-0000-0000-0000-000000000007', 'BIDV',        '0011007654321', 'RYAN HUU HUYNH HN')
) AS v(email, shop_name, pickup_address_id, bank_name, bank_account_no, bank_account_holder)
JOIN users u ON u.email = v.email
LEFT JOIN addresses a ON a.id = v.pickup_address_id::uuid
ON CONFLICT (user_id) DO UPDATE
    SET pickup_address_id = COALESCE(shop_profiles.pickup_address_id, EXCLUDED.pickup_address_id),
        updated_at = now();

INSERT INTO staff_profiles (user_id, hub_id, finance_scope, employee_code, vehicle_plate, max_capacity_gram, max_orders_per_shift)
SELECT u.id, h.id, v.finance_scope, v.employee_code, v.vehicle_plate, v.max_capacity_gram, v.max_orders_per_shift
FROM (
    VALUES
        ('ryan.huuhuynh@dispatcher.com',          'BC-SG-Q1',   NULL,      'RYAN-DSP-SG1', NULL,          NULL,  NULL),
        ('ryan.huuhuynh@accountant.com',          NULL,         'CENTRAL', 'RYAN-ACC-001', NULL,          NULL,  NULL),
        ('ryan.huuhuynh.central2@accountant.com', NULL,         'CENTRAL', 'RYAN-ACC-002', NULL,          NULL,  NULL),
        ('ryan.huuhuynh.sg1@accountant.com',      'BC-SG-Q1',   'HUB',     'RYAN-ACC-SG1', NULL,          NULL,  NULL),
        ('ryan.huuhuynh.td@accountant.com',       'BC-SG-TD',   'HUB',     'RYAN-ACC-TD1', NULL,          NULL,  NULL),
        ('ryan.huuhuynh.hn@accountant.com',       'BC-HN-CG',   'HUB',     'RYAN-ACC-HN1', NULL,          NULL,  NULL),
        ('ryan.huuhuynh@shipper.com',             'BC-SG-Q1',   NULL,      'RYAN-SHP-SG1', '59X3-888.01', 50000, 30),
        ('ryan.huuhuynh.sg2@shipper.com',         'BC-SG-Q1',   NULL,      'RYAN-SHP-SG2', '59X3-888.02', 60000, 30),
        ('ryan.huuhuynh.td@shipper.com',          'BC-SG-TD',   NULL,      'RYAN-SHP-TD1', '59X3-888.03', 50000, 30),
        ('ryan.huuhuynh.hn@shipper.com',          'BC-HN-CG',   NULL,      'RYAN-SHP-HN1', '29D1-888.01', 50000, 30),
        ('ryan.huuhuynh.dn@shipper.com',          'BC-DN-HC',   NULL,      'RYAN-SHP-DN1', '43D1-888.01', 50000, 30),
        ('ryan.huuhuynh.hn@dispatcher.com',       'BC-HN-CG',   NULL,      'RYAN-DSP-HN1', NULL,          NULL,  NULL),
        ('ryan.huuhuynh.td@dispatcher.com',       'BC-SG-TD',   NULL,      'RYAN-DSP-TD1', NULL,          NULL,  NULL),
        ('ryan.huuhuynh.dn@dispatcher.com',       'BC-DN-HC',   NULL,      'RYAN-DSP-DN1', NULL,          NULL,  NULL),
        ('ryan.huuhuynh.hsg@dispatcher.com',      'HUB-SG-REG', NULL,      'RYAN-DSP-HSG', NULL,          NULL,  NULL),
        ('ryan.huuhuynh.hhn@dispatcher.com',      'HUB-HN-REG', NULL,      'RYAN-DSP-HHN', NULL,          NULL,  NULL),
        ('ryan.huuhuynh.hdn@dispatcher.com',      'HUB-DN-REG', NULL,      'RYAN-DSP-HDN', NULL,          NULL,  NULL)
) AS v(email, hub_code, finance_scope, employee_code, vehicle_plate, max_capacity_gram, max_orders_per_shift)
JOIN users u ON u.email = v.email
LEFT JOIN hubs h ON h.code = v.hub_code
ON CONFLICT (user_id) DO UPDATE
    SET hub_id = EXCLUDED.hub_id,
        finance_scope = EXCLUDED.finance_scope,
        vehicle_plate = COALESCE(staff_profiles.vehicle_plate, EXCLUDED.vehicle_plate),
        max_capacity_gram = COALESCE(staff_profiles.max_capacity_gram, EXCLUDED.max_capacity_gram),
        max_orders_per_shift = COALESCE(staff_profiles.max_orders_per_shift, EXCLUDED.max_orders_per_shift),
        updated_at = now();

-- =============================================================================
-- 6. SERVICE TYPES & RATE CARDS (1 historical inactive + 6 active)
-- =============================================================================
INSERT INTO service_types (id, code, name, volumetric_divisor, sla_hours)
VALUES
    ('20000000-0000-0000-0000-000000000001', 'STANDARD', 'Chuyển phát Tiêu chuẩn', 6000, 72),
    ('20000000-0000-0000-0000-000000000002', 'EXPRESS',  'Chuyển phát Nhanh',      5000, 24)
ON CONFLICT DO NOTHING;

INSERT INTO rate_cards (
    id, service_type_id, zone_type, base_weight_gram, base_price,
    step_weight_gram, step_price, return_fee_ratio, is_active, effective_from
)
SELECT
    v.id::uuid, st.id, v.zone_type, v.base_weight_gram, v.base_price::numeric(15,2),
    v.step_weight_gram, v.step_price::numeric(15,2), v.return_fee_ratio::numeric(4,2),
    v.is_active, v.effective_from
FROM (
    VALUES
        ('21000000-0000-0000-0000-000000000000', 'STANDARD', 'INTRA_PROVINCE', 1000, 15000.00, 500, 2500.00, 0.50, FALSE, now() - INTERVAL '90 days'),
        ('21000000-0000-0000-0000-000000000001', 'STANDARD', 'INTRA_PROVINCE', 1000, 18000.00, 500, 3000.00, 0.50, TRUE,  now() - INTERVAL '30 days'),
        ('21000000-0000-0000-0000-000000000002', 'STANDARD', 'SAME_REGION',    1000, 25000.00, 500, 4000.00, 0.50, TRUE,  now() - INTERVAL '30 days'),
        ('21000000-0000-0000-0000-000000000003', 'STANDARD', 'INTER_REGION',   1000, 32000.00, 500, 5000.00, 0.50, TRUE,  now() - INTERVAL '30 days'),
        ('21000000-0000-0000-0000-000000000004', 'EXPRESS',  'INTRA_PROVINCE', 1000, 28000.00, 500, 5000.00, 0.50, TRUE,  now() - INTERVAL '30 days'),
        ('21000000-0000-0000-0000-000000000005', 'EXPRESS',  'SAME_REGION',    1000, 38000.00, 500, 6000.00, 0.50, TRUE,  now() - INTERVAL '30 days'),
        ('21000000-0000-0000-0000-000000000006', 'EXPRESS',  'INTER_REGION',   1000, 48000.00, 500, 8000.00, 0.50, TRUE,  now() - INTERVAL '30 days')
) AS v(id, service_code, zone_type, base_weight_gram, base_price, step_weight_gram, step_price, return_fee_ratio, is_active, effective_from)
JOIN service_types st ON st.code = v.service_code
ON CONFLICT DO NOTHING;

-- =============================================================================
-- 7. DEMO SHIPMENTS (17 shipments covering all lifecycle states & core features)
--    Time windows: minutes from midnight 0..1439 (V15), delivered_at >= created_at (V17)
-- =============================================================================
INSERT INTO shipments (
    id, tracking_code, shop_id, service_type_id, rate_card_id, current_status,
    origin_hub_id, dest_hub_id, current_hub_id,
    assigned_pickup_shipper_id, assigned_delivery_shipper_id,
    sender_name, sender_phone, pickup_address_id,
    receiver_name, receiver_phone, delivery_address_id,
    actual_weight_gram, length_cm, width_cm, height_cm, chargeable_weight_gram,
    declared_value, cod_amount, base_fee, shipping_fee, insurance_fee, return_fee,
    fee_payer, amount_to_collect,
    delivery_time_window_start, delivery_time_window_end, scheduled_delivery_date,
    pickup_attempt_count, attempt_count, rescue_count,
    sla_deadline, on_hold_at, rescue_deadline, version, created_at, delivered_at
)
SELECT
    v.id::uuid,
    v.tracking_code,
    shop_u.id,
    st.id,
    rc.id,
    v.current_status,
    orig_h.id,
    dest_h.id,
    curr_h.id,
    pk_u.id,
    dl_u.id,
    v.sender_name,
    v.sender_phone,
    v.pickup_address_id::uuid,
    v.receiver_name,
    v.receiver_phone,
    v.delivery_address_id::uuid,
    v.actual_weight_gram,
    v.length_cm,
    v.width_cm,
    v.height_cm,
    v.chargeable_weight_gram,
    v.declared_value::numeric(15,2),
    v.cod_amount::numeric(15,2),
    v.base_fee::numeric(15,2),
    v.shipping_fee::numeric(15,2),
    v.insurance_fee::numeric(15,2),
    v.return_fee::numeric(15,2),
    v.fee_payer,
    v.amount_to_collect::numeric(15,2),
    v.tw_start,
    v.tw_end,
    v.scheduled_date,
    v.pickup_attempt_count,
    v.attempt_count,
    v.rescue_count,
    v.sla_deadline,
    v.on_hold_at,
    v.rescue_deadline,
    0,
    v.created_at,
    v.delivered_at
FROM (
    VALUES
        -- 1. CREATED
        ('51000000-0000-0000-0000-000000000001', 'LXDEMO0001', 'ryan.huuhuynh@shop.com',    'STANDARD', 'INTRA_PROVINCE', 'CREATED',            'BC-SG-Q1', 'BC-SG-TD', NULL,         NULL,                        NULL,                           'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Nguyễn Minh Anh',       '0912345001', '40000000-0000-0000-0000-000000000005',  800, 20, 15, 10,  800,  400000.00,  350000.00, 18000.00, 18000.00,    0.00,  9000.00, 'SENDER',    350000.00, 540,  720, CURRENT_DATE + 1, 0, 0, 0, now() + INTERVAL '70 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '2 hours',       NULL::timestamptz),
        -- 2. PICKUP_ASSIGNED
        ('51000000-0000-0000-0000-000000000002', 'LXDEMO0002', 'ryan.huuhuynh@shop.com',    'STANDARD', 'SAME_REGION',    'PICKUP_ASSIGNED',    'BC-SG-Q1', 'BC-CT-NK', NULL,         'ryan.huuhuynh@shipper.com', NULL,                           'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Trần Thanh Bình',       '0912345002', '40000000-0000-0000-0000-000000000010', 1200, 25, 20, 10, 1200,  600000.00,  520000.00, 29000.00, 29000.00,    0.00, 14500.00, 'RECEIVER',  549000.00, 540, 1020, CURRENT_DATE + 1, 0, 0, 0, now() + INTERVAL '68 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '4 hours',       NULL::timestamptz),
        -- 3. PICKED_UP
        ('51000000-0000-0000-0000-000000000003', 'LXDEMO0003', 'ryan.huuhuynh@shop.com',    'EXPRESS',  'INTER_REGION',   'PICKED_UP',          'BC-SG-Q1', 'BC-DN-HC', NULL,         'ryan.huuhuynh@shipper.com', NULL,                           'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Lê Hoàng Châu',         '0912345003', '40000000-0000-0000-0000-000000000009', 1500, 25, 20, 12, 1500,  950000.00,  890000.00, 56000.00, 56000.00,    0.00, 28000.00, 'SENDER',    890000.00, 480,  720, CURRENT_DATE + 1, 1, 0, 0, now() + INTERVAL '19 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '5 hours',       NULL::timestamptz),
        -- 4. AT_ORIGIN_HUB (to HN)
        ('51000000-0000-0000-0000-000000000004', 'LXDEMO0004', 'ryan.huuhuynh@shop.com',    'EXPRESS',  'INTER_REGION',   'AT_ORIGIN_HUB',      'BC-SG-Q1', 'BC-HN-CG', 'BC-SG-Q1',   'ryan.huuhuynh@shipper.com', NULL,                           'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Phạm Quang Dũng',       '0912345004', '40000000-0000-0000-0000-000000000007', 1000, 20, 15, 10, 1000, 1500000.00, 1250000.00, 48000.00, 55500.00, 7500.00, 24000.00, 'SENDER',   1250000.00, 540,  720, CURRENT_DATE + 1, 1, 0, 0, now() + INTERVAL '18 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '6 hours',       NULL::timestamptz),
        -- 5. AT_ORIGIN_HUB (to TD)
        ('51000000-0000-0000-0000-000000000005', 'LXDEMO0005', 'ryan.huuhuynh@shop.com',    'STANDARD', 'INTRA_PROVINCE', 'AT_ORIGIN_HUB',      'BC-SG-Q1', 'BC-SG-TD', 'BC-SG-Q1',   'ryan.huuhuynh@shipper.com', NULL,                           'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Vũ Thị Em',             '0912345005', '40000000-0000-0000-0000-000000000005', 2000, 30, 20, 15, 2000,  500000.00,  450000.00, 24000.00, 24000.00,    0.00, 12000.00, 'RECEIVER',  474000.00, 810, 1050, CURRENT_DATE + 1, 1, 0, 0, now() + INTERVAL '64 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '8 hours',       NULL::timestamptz),
        -- 6. IN_LINEHAUL (HUB-SG-REG -> HUB-HN-REG in MF-DEMO-01)
        ('51000000-0000-0000-0000-000000000006', 'LXDEMO0006', 'ryan.huuhuynh@shop.com',    'EXPRESS',  'INTER_REGION',   'IN_LINEHAUL',        'BC-SG-Q1', 'BC-HN-CG', 'HUB-SG-REG', 'ryan.huuhuynh@shipper.com', NULL,                           'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Ngô Gia Phúc',          '0912345006', '40000000-0000-0000-0000-000000000008', 1000, 20, 15, 10, 1000,  700000.00,  680000.00, 48000.00, 48000.00,    0.00, 24000.00, 'SENDER',    680000.00, 540,  720, CURRENT_DATE + 1, 1, 0, 0, now() + INTERVAL '14 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '10 hours',      NULL::timestamptz),
        -- 7. AT_DEST_HUB (VRPTW candidate #1 at BC-SG-Q1)
        ('51000000-0000-0000-0000-000000000007', 'LXDEMO0007', 'ryan.huuhuynh@shop.com',    'STANDARD', 'INTRA_PROVINCE', 'AT_DEST_HUB',        'BC-SG-Q1', 'BC-SG-Q1', 'BC-SG-Q1',   'ryan.huuhuynh@shipper.com', NULL,                           'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Đặng Thùy Giang',       '0912345007', '40000000-0000-0000-0000-000000000002',  900, 20, 15, 10,  900,  300000.00,  290000.00, 18000.00, 18000.00,    0.00,  9000.00, 'RECEIVER',  308000.00, 480,  720, CURRENT_DATE,     1, 0, 0, now() + INTERVAL '60 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '12 hours',      NULL::timestamptz),
        -- 8. AT_DEST_HUB (VRPTW candidate #2 at BC-SG-Q1)
        ('51000000-0000-0000-0000-000000000008', 'LXDEMO0008', 'ryan.huuhuynh@shop.com',    'EXPRESS',  'INTRA_PROVINCE', 'AT_DEST_HUB',        'BC-SG-Q1', 'BC-SG-Q1', 'BC-SG-Q1',   'ryan.huuhuynh@shipper.com', NULL,                           'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Bùi Quốc Hải',          '0912345008', '40000000-0000-0000-0000-000000000003', 1400, 25, 18, 12, 1400,  800000.00,  750000.00, 33000.00, 33000.00,    0.00, 16500.00, 'SENDER',    750000.00, 540,  780, CURRENT_DATE,     1, 0, 0, now() + INTERVAL '12 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '12 hours',      NULL::timestamptz),
        -- 9. AT_DEST_HUB (VRPTW candidate #3 at BC-SG-Q1)
        ('51000000-0000-0000-0000-000000000009', 'LXDEMO0009', 'ryan.huuhuynh@shop.com',    'STANDARD', 'INTRA_PROVINCE', 'AT_DEST_HUB',        'BC-SG-Q1', 'BC-SG-Q1', 'BC-SG-Q1',   'ryan.huuhuynh@shipper.com', NULL,                           'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Nguyễn Thảo Vy',        '0912345009', '40000000-0000-0000-0000-000000000004',  700, 20, 15, 10,  700,  450000.00,  410000.00, 18000.00, 18000.00,    0.00,  9000.00, 'SENDER',    410000.00, 780, 1020, CURRENT_DATE,     1, 0, 0, now() + INTERVAL '58 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '14 hours',      NULL::timestamptz),
        -- 10. AT_DEST_HUB (VRPTW candidate #4 + B9/C3 incoming shipment to ryan_shop)
        ('51000000-0000-0000-0000-000000000010', 'LXDEMO0010', 'ryan.huuhuynh.hn@shop.com', 'STANDARD', 'INTER_REGION',   'AT_DEST_HUB',        'BC-HN-CG', 'BC-SG-Q1', 'BC-SG-Q1',   'ryan.huuhuynh.hn@shipper.com', NULL,                        'Ryan Express Shop Hà Nội', '0901000018', '40000000-0000-0000-0000-000000000007', 'Ryan Huu Huynh (Shop)', '0901000005', '40000000-0000-0000-0000-000000000001', 1000, 20, 15, 10, 1000,  600000.00,  550000.00, 32000.00, 32000.00,    0.00, 16000.00, 'SENDER',    550000.00, 540,  720, CURRENT_DATE,     1, 0, 0, now() + INTERVAL '48 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '24 hours',      NULL::timestamptz),
        -- 11. OUT_FOR_DELIVERY (on VRPTW route 72000000-...-0001)
        ('51000000-0000-0000-0000-000000000011', 'LXDEMO0011', 'ryan.huuhuynh@shop.com',    'STANDARD', 'INTRA_PROVINCE', 'OUT_FOR_DELIVERY',   'BC-SG-Q1', 'BC-SG-Q1', 'BC-SG-Q1',   'ryan.huuhuynh@shipper.com', 'ryan.huuhuynh@shipper.com',    'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Hoàng Thị Kim',         '0912345011', '40000000-0000-0000-0000-000000000013',  600, 20, 15,  8,  600,  450000.00,  420000.00, 18000.00, 18000.00,    0.00,  9000.00, 'SENDER',    420000.00, 480,  720, CURRENT_DATE,     1, 0, 0, now() + INTERVAL '54 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '18 hours',      NULL::timestamptz),
        -- 12. OUT_FOR_DELIVERY (on VRPTW route 72000000-...-0001)
        ('51000000-0000-0000-0000-000000000012', 'LXDEMO0012', 'ryan.huuhuynh@shop.com',    'STANDARD', 'INTRA_PROVINCE', 'OUT_FOR_DELIVERY',   'BC-SG-Q1', 'BC-SG-Q1', 'BC-SG-Q1',   'ryan.huuhuynh@shipper.com', 'ryan.huuhuynh@shipper.com',    'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Phan Văn Long',         '0912345012', '40000000-0000-0000-0000-000000000014', 1000, 22, 16, 10, 1000,  350000.00,  310000.00, 18000.00, 18000.00,    0.00,  9000.00, 'RECEIVER',  328000.00, 780, 1020, CURRENT_DATE,     1, 0, 0, now() + INTERVAL '54 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '18 hours',      NULL::timestamptz),
        -- 13. ON_HOLD_FOR_RETURN (H4 rescue 24h demo at BC-SG-TD)
        ('51000000-0000-0000-0000-000000000013', 'LXDEMO0013', 'ryan.huuhuynh@shop.com',    'STANDARD', 'INTRA_PROVINCE', 'ON_HOLD_FOR_RETURN', 'BC-SG-Q1', 'BC-SG-TD', 'BC-SG-TD',   'ryan.huuhuynh@shipper.com', 'ryan.huuhuynh.td@shipper.com', 'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Đỗ Gia Hân',            '0912345013', '40000000-0000-0000-0000-000000000006',  900, 20, 15, 10,  900,  500000.00,  480000.00, 18000.00, 18000.00,    0.00,  9000.00, 'SENDER',    480000.00, 540,  720, CURRENT_DATE - 1, 1, 3, 0, now() + INTERVAL '24 hours',  now() - INTERVAL '4 hours', now() + INTERVAL '20 hours', now() - INTERVAL '2 days',      NULL::timestamptz),
        -- 14. DELIVERED (COD collected, pending shipper shift handover)
        ('51000000-0000-0000-0000-000000000014', 'LXDEMO0014', 'ryan.huuhuynh@shop.com',    'STANDARD', 'INTRA_PROVINCE', 'DELIVERED',          'BC-SG-Q1', 'BC-SG-Q1', 'BC-SG-Q1',   'ryan.huuhuynh@shipper.com', 'ryan.huuhuynh@shipper.com',    'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Lý Ngọc Mai',           '0912345014', '40000000-0000-0000-0000-000000000004',  700, 20, 15, 10,  700,  650000.00,  600000.00, 18000.00, 18000.00,    0.00,  9000.00, 'SENDER',    600000.00, 540,  720, CURRENT_DATE,     1, 1, 0, now() + INTERVAL '46 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '26 hours',      now() - INTERVAL '2 hours'),
        -- 15. DELIVERED (COD remitted to Hub, ready for Central Accountant settlement)
        ('51000000-0000-0000-0000-000000000015', 'LXDEMO0015', 'ryan.huuhuynh@shop.com',    'EXPRESS',  'INTER_REGION',   'DELIVERED',          'BC-SG-Q1', 'BC-HN-CG', 'BC-HN-CG',   'ryan.huuhuynh@shipper.com', 'ryan.huuhuynh.hn@shipper.com', 'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Đinh Trọng Nghĩa',      '0912345015', '40000000-0000-0000-0000-000000000007', 1000, 20, 15, 10, 1000,  950000.00,  950000.00, 48000.00, 48000.00,    0.00, 24000.00, 'RECEIVER',  998000.00, 540,  720, CURRENT_DATE - 1, 1, 1, 0, now() - INTERVAL '24 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '2 days',        now() - INTERVAL '1 day 6 hours'),
        -- 16. DELIVERED (full COD + Maker-Checker Settlement SB-DEMO-001 PAID)
        ('51000000-0000-0000-0000-000000000016', 'LXDEMO0016', 'ryan.huuhuynh@shop.com',    'STANDARD', 'INTRA_PROVINCE', 'DELIVERED',          'BC-SG-Q1', 'BC-SG-Q1', 'BC-SG-Q1',   'ryan.huuhuynh@shipper.com', 'ryan.huuhuynh@shipper.com',    'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Tô Minh Quân',          '0912345016', '40000000-0000-0000-0000-000000000002',  900, 20, 15, 10,  900, 1200000.00, 1200000.00, 18000.00, 24000.00, 6000.00,  9000.00, 'SENDER',   1200000.00, 540,  720, CURRENT_DATE - 3, 1, 1, 0, now() - INTERVAL '24 hours',  NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '4 days',        now() - INTERVAL '3 days 6 hours'),
        -- 17. RETURNED (eligible for settlement fee deduction demo alongside LXDEMO0015)
        ('51000000-0000-0000-0000-000000000017', 'LXDEMO0017', 'ryan.huuhuynh@shop.com',    'STANDARD', 'INTRA_PROVINCE', 'RETURNED',           'BC-SG-Q1', 'BC-SG-TD', 'BC-SG-Q1',   'ryan.huuhuynh@shipper.com', 'ryan.huuhuynh.td@shipper.com', 'Ryan Express Shop HCM',    '0901000005', '40000000-0000-0000-0000-000000000001', 'Cao Thị Thảo',          '0912345017', '40000000-0000-0000-0000-000000000006',  800, 20, 15, 10,  800,  300000.00,  280000.00, 18000.00, 18000.00,    0.00,  9000.00, 'SENDER',    280000.00, 540,  720, CURRENT_DATE - 2, 1, 3, 0, now() - INTERVAL '1 day',     NULL::timestamptz,        NULL::timestamptz,         now() - INTERVAL '3 days',        NULL::timestamptz)
) AS v(
    id, tracking_code, shop_email, service_code, zone_type, current_status,
    origin_hub_code, dest_hub_code, current_hub_code,
    pickup_shipper_email, delivery_shipper_email,
    sender_name, sender_phone, pickup_address_id,
    receiver_name, receiver_phone, delivery_address_id,
    actual_weight_gram, length_cm, width_cm, height_cm, chargeable_weight_gram,
    declared_value, cod_amount, base_fee, shipping_fee, insurance_fee, return_fee,
    fee_payer, amount_to_collect,
    tw_start, tw_end, scheduled_date,
    pickup_attempt_count, attempt_count, rescue_count,
    sla_deadline, on_hold_at, rescue_deadline, created_at, delivered_at
)
JOIN users shop_u ON shop_u.email = v.shop_email
JOIN service_types st ON st.code = v.service_code
JOIN rate_cards rc ON rc.service_type_id = st.id AND rc.zone_type = v.zone_type AND rc.is_active = TRUE
JOIN hubs orig_h ON orig_h.code = v.origin_hub_code
JOIN hubs dest_h ON dest_h.code = v.dest_hub_code
LEFT JOIN hubs curr_h ON curr_h.code = v.current_hub_code
LEFT JOIN users pk_u ON pk_u.email = v.pickup_shipper_email
LEFT JOIN users dl_u ON dl_u.email = v.delivery_shipper_email
ON CONFLICT DO NOTHING;

-- =============================================================================
-- 8. TRACKING EVENTS (append-only, chronological)
-- =============================================================================
INSERT INTO tracking_events (id, shipment_id, status, hub_id, actor_id, reason_code, note, lat, lng, occurred_at)
SELECT v.id::uuid, s.id, v.status, h.id, a.id, v.reason_code, v.note, h.lat, h.lng, v.occurred_at
FROM (
    VALUES
        -- LXDEMO0001
        ('52000000-0000-0000-0000-000000000001', 'LXDEMO0001', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '2 hours'),
        -- LXDEMO0002
        ('52000000-0000-0000-0000-000000000002', 'LXDEMO0002', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '4 hours'),
        ('52000000-0000-0000-0000-000000000003', 'LXDEMO0002', 'PICKUP_ASSIGNED',    'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã phân công Shipper Q1 lấy hàng',                         now() - INTERVAL '3 hours'),
        -- LXDEMO0003
        ('52000000-0000-0000-0000-000000000004', 'LXDEMO0003', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '5 hours'),
        ('52000000-0000-0000-0000-000000000005', 'LXDEMO0003', 'PICKUP_ASSIGNED',    'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã phân công Shipper Q1 lấy hàng',                         now() - INTERVAL '4 hours 30 minutes'),
        ('52000000-0000-0000-0000-000000000006', 'LXDEMO0003', 'PICKED_UP',          'BC-SG-Q1',   'ryan.huuhuynh@shipper.com',      NULL,                    'Shipper đã lấy hàng tại Shop',                             now() - INTERVAL '4 hours'),
        -- LXDEMO0004
        ('52000000-0000-0000-0000-000000000007', 'LXDEMO0004', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '6 hours'),
        ('52000000-0000-0000-0000-000000000008', 'LXDEMO0004', 'PICKED_UP',          'BC-SG-Q1',   'ryan.huuhuynh@shipper.com',      NULL,                    'Shipper đã lấy hàng tại Shop',                             now() - INTERVAL '5 hours'),
        ('52000000-0000-0000-0000-000000000009', 'LXDEMO0004', 'AT_ORIGIN_HUB',      'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã nhập kho Bưu cục Sài Gòn Trung tâm',                    now() - INTERVAL '4 hours'),
        -- LXDEMO0005
        ('52000000-0000-0000-0000-000000000010', 'LXDEMO0005', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '8 hours'),
        ('52000000-0000-0000-0000-000000000011', 'LXDEMO0005', 'PICKED_UP',          'BC-SG-Q1',   'ryan.huuhuynh@shipper.com',      NULL,                    'Shipper đã lấy hàng tại Shop',                             now() - INTERVAL '7 hours'),
        ('52000000-0000-0000-0000-000000000012', 'LXDEMO0005', 'AT_ORIGIN_HUB',      'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã nhập kho Bưu cục Sài Gòn Trung tâm',                    now() - INTERVAL '6 hours'),
        -- LXDEMO0006
        ('52000000-0000-0000-0000-000000000013', 'LXDEMO0006', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '10 hours'),
        ('52000000-0000-0000-0000-000000000014', 'LXDEMO0006', 'AT_ORIGIN_HUB',      'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã nhập kho Bưu cục Sài Gòn Trung tâm',                    now() - INTERVAL '8 hours'),
        ('52000000-0000-0000-0000-000000000015', 'LXDEMO0006', 'IN_LINEHAUL',        'HUB-SG-REG', 'ryan.huuhuynh.hsg@dispatcher.com', NULL,                  'Đã xuất tuyến trung chuyển HUB-SG-REG -> HUB-HN-REG',      now() - INTERVAL '5 hours'),
        -- LXDEMO0007
        ('52000000-0000-0000-0000-000000000016', 'LXDEMO0007', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '12 hours'),
        ('52000000-0000-0000-0000-000000000017', 'LXDEMO0007', 'AT_DEST_HUB',        'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Cùng bưu cục - sẵn sàng điều phối giao',                   now() - INTERVAL '10 hours'),
        -- LXDEMO0008
        ('52000000-0000-0000-0000-000000000018', 'LXDEMO0008', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '12 hours'),
        ('52000000-0000-0000-0000-000000000019', 'LXDEMO0008', 'AT_DEST_HUB',        'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Cùng bưu cục - sẵn sàng điều phối giao',                   now() - INTERVAL '10 hours'),
        -- LXDEMO0009
        ('52000000-0000-0000-0000-000000000020', 'LXDEMO0009', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '14 hours'),
        ('52000000-0000-0000-0000-000000000021', 'LXDEMO0009', 'AT_DEST_HUB',        'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Cùng bưu cục - sẵn sàng điều phối giao',                   now() - INTERVAL '11 hours'),
        -- LXDEMO0010 (incoming to ryan_shop)
        ('52000000-0000-0000-0000-000000000022', 'LXDEMO0010', 'CREATED',            NULL,         'ryan.huuhuynh.hn@shop.com',      NULL,                    'Shop Hà Nội tạo đơn gửi vào TP.HCM',                       now() - INTERVAL '24 hours'),
        ('52000000-0000-0000-0000-000000000023', 'LXDEMO0010', 'AT_ORIGIN_HUB',      'BC-HN-CG',   'ryan.huuhuynh.hn@dispatcher.com', NULL,                   'Đã nhập kho Bưu cục Cầu Giấy HN',                          now() - INTERVAL '20 hours'),
        ('52000000-0000-0000-0000-000000000024', 'LXDEMO0010', 'IN_LINEHAUL',        'HUB-HN-REG', 'ryan.huuhuynh.hhn@dispatcher.com', NULL,                  'Đang trung chuyển liên miền HN -> SG',                     now() - INTERVAL '16 hours'),
        ('52000000-0000-0000-0000-000000000025', 'LXDEMO0010', 'AT_DEST_HUB',        'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã đến Bưu cục Sài Gòn Trung tâm (có thể đổi lịch C3)',    now() - INTERVAL '6 hours'),
        -- LXDEMO0011
        ('52000000-0000-0000-0000-000000000026', 'LXDEMO0011', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '18 hours'),
        ('52000000-0000-0000-0000-000000000027', 'LXDEMO0011', 'AT_DEST_HUB',        'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã nhập kho giao hàng tại Q1',                             now() - INTERVAL '14 hours'),
        ('52000000-0000-0000-0000-000000000028', 'LXDEMO0011', 'OUT_FOR_DELIVERY',   'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã xuất tuyến giao hàng VRPTW',                            now() - INTERVAL '3 hours'),
        -- LXDEMO0012
        ('52000000-0000-0000-0000-000000000029', 'LXDEMO0012', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '18 hours'),
        ('52000000-0000-0000-0000-000000000030', 'LXDEMO0012', 'AT_DEST_HUB',        'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã nhập kho giao hàng tại Q1',                             now() - INTERVAL '14 hours'),
        ('52000000-0000-0000-0000-000000000031', 'LXDEMO0012', 'OUT_FOR_DELIVERY',   'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã xuất tuyến giao hàng VRPTW',                            now() - INTERVAL '3 hours'),
        -- LXDEMO0013 (ON_HOLD_FOR_RETURN)
        ('52000000-0000-0000-0000-000000000032', 'LXDEMO0013', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '2 days'),
        ('52000000-0000-0000-0000-000000000033', 'LXDEMO0013', 'AT_DEST_HUB',        'BC-SG-TD',   'ryan.huuhuynh.td@dispatcher.com', NULL,                   'Đã đến Bưu cục Thủ Đức',                                   now() - INTERVAL '1 day 12 hours'),
        ('52000000-0000-0000-0000-000000000034', 'LXDEMO0013', 'OUT_FOR_DELIVERY',   'BC-SG-TD',   'ryan.huuhuynh.td@dispatcher.com', NULL,                   'Shipper Thủ Đức giao lần 3',                               now() - INTERVAL '6 hours'),
        ('52000000-0000-0000-0000-000000000035', 'LXDEMO0013', 'DELIVERY_FAILED',    'BC-SG-TD',   'ryan.huuhuynh.td@shipper.com',   'NO_ANSWER',             'Giao thất bại lần 3 - khách không nghe máy',               now() - INTERVAL '4 hours'),
        ('52000000-0000-0000-0000-000000000036', 'LXDEMO0013', 'ON_HOLD_FOR_RETURN', 'BC-SG-TD',   'ryan.huuhuynh.td@shipper.com',   'NO_ANSWER',             'Chờ Shop cứu đơn trong vòng 24 giờ (H4)',                  now() - INTERVAL '4 hours'),
        -- LXDEMO0014 (DELIVERED, pending handover)
        ('52000000-0000-0000-0000-000000000037', 'LXDEMO0014', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '26 hours'),
        ('52000000-0000-0000-0000-000000000038', 'LXDEMO0014', 'AT_DEST_HUB',        'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã nhập kho giao hàng tại Q1',                             now() - INTERVAL '20 hours'),
        ('52000000-0000-0000-0000-000000000039', 'LXDEMO0014', 'OUT_FOR_DELIVERY',   'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã xuất tuyến giao hàng VRPTW',                            now() - INTERVAL '6 hours'),
        ('52000000-0000-0000-0000-000000000040', 'LXDEMO0014', 'DELIVERED',          'BC-SG-Q1',   'ryan.huuhuynh@shipper.com',      NULL,                    'Giao thành công - chờ shipper đóng ca nộp quỹ COD',        now() - INTERVAL '2 hours'),
        -- LXDEMO0015 (DELIVERED, remitted to Hub)
        ('52000000-0000-0000-0000-000000000041', 'LXDEMO0015', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '2 days'),
        ('52000000-0000-0000-0000-000000000042', 'LXDEMO0015', 'AT_ORIGIN_HUB',      'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã nhập kho Bưu cục Sài Gòn Trung tâm',                    now() - INTERVAL '1 day 18 hours'),
        ('52000000-0000-0000-0000-000000000043', 'LXDEMO0015', 'IN_LINEHAUL',        'HUB-SG-REG', 'ryan.huuhuynh.hsg@dispatcher.com', NULL,                  'Đã trung chuyển liên miền SG -> HN',                       now() - INTERVAL '1 day 16 hours'),
        ('52000000-0000-0000-0000-000000000044', 'LXDEMO0015', 'AT_DEST_HUB',        'BC-HN-CG',   'ryan.huuhuynh.hn@dispatcher.com', NULL,                   'Đã đến Bưu cục Cầu Giấy HN',                               now() - INTERVAL '1 day 12 hours'),
        ('52000000-0000-0000-0000-000000000045', 'LXDEMO0015', 'OUT_FOR_DELIVERY',   'BC-HN-CG',   'ryan.huuhuynh.hn@dispatcher.com', NULL,                   'Shipper Cầu Giấy HN đang giao',                            now() - INTERVAL '1 day 8 hours'),
        ('52000000-0000-0000-0000-000000000046', 'LXDEMO0015', 'DELIVERED',          'BC-HN-CG',   'ryan.huuhuynh.hn@shipper.com',   NULL,                    'Giao thành công - đã thu hộ và nộp quỹ về Hub',            now() - INTERVAL '1 day 6 hours'),
        -- LXDEMO0016 (DELIVERED, settled PAID)
        ('52000000-0000-0000-0000-000000000047', 'LXDEMO0016', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '4 days'),
        ('52000000-0000-0000-0000-000000000048', 'LXDEMO0016', 'AT_DEST_HUB',        'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã nhập kho giao hàng tại Q1',                             now() - INTERVAL '3 days 18 hours'),
        ('52000000-0000-0000-0000-000000000049', 'LXDEMO0016', 'OUT_FOR_DELIVERY',   'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Shipper Q1 đang giao',                                     now() - INTERVAL '3 days 10 hours'),
        ('52000000-0000-0000-0000-000000000050', 'LXDEMO0016', 'DELIVERED',          'BC-SG-Q1',   'ryan.huuhuynh@shipper.com',      NULL,                    'Giao thành công - đã đối soát PAID trong SB-DEMO-001',     now() - INTERVAL '3 days 6 hours'),
        -- LXDEMO0017 (RETURNED)
        ('52000000-0000-0000-0000-000000000051', 'LXDEMO0017', 'CREATED',            NULL,         'ryan.huuhuynh@shop.com',         NULL,                    'Shop đã tạo vận đơn mới',                                  now() - INTERVAL '3 days'),
        ('52000000-0000-0000-0000-000000000052', 'LXDEMO0017', 'ON_HOLD_FOR_RETURN', 'BC-SG-TD',   'ryan.huuhuynh.td@shipper.com',   'NO_ANSWER',             'Giao thất bại 3 lần',                                      now() - INTERVAL '2 days'),
        ('52000000-0000-0000-0000-000000000053', 'LXDEMO0017', 'RETURN_INITIATED',   'BC-SG-TD',   'ryan.huuhuynh.td@dispatcher.com', 'RESCUE_EXPIRED',       'Quá hạn cứu đơn - khởi tạo hoàn hàng',                     now() - INTERVAL '1 day 12 hours'),
        ('52000000-0000-0000-0000-000000000054', 'LXDEMO0017', 'IN_RETURN_TRANSIT',  'HUB-SG-REG', 'ryan.huuhuynh.hsg@dispatcher.com', NULL,                  'Đang hoàn hàng về Bưu cục gốc',                            now() - INTERVAL '1 day'),
        ('52000000-0000-0000-0000-000000000055', 'LXDEMO0017', 'RETURNED',           'BC-SG-Q1',   'ryan.huuhuynh@dispatcher.com',   NULL,                    'Đã hoàn hàng thành công về Shop',                          now() - INTERVAL '12 hours')
) AS v(id, tracking_code, status, hub_code, actor_email, reason_code, note, occurred_at)
JOIN shipments s ON s.tracking_code = v.tracking_code
LEFT JOIN hubs h ON h.code = v.hub_code
LEFT JOIN users a ON a.email = v.actor_email
ON CONFLICT DO NOTHING;

-- =============================================================================
-- 9. HUB-AND-SPOKE LINEHAUL (2 trips, 2 manifests, 2 manifest_items)
-- =============================================================================
INSERT INTO trips (id, code, origin_hub_id, dest_hub_id, vehicle_plate, driver_name, status, departed_at, arrived_at)
SELECT v.id::uuid, v.code, oh.id, dh.id, v.vehicle_plate, v.driver_name, v.status, v.departed_at, v.arrived_at
FROM (
    VALUES
        ('62000000-0000-0000-0000-000000000001', 'TRIP-DEMO-01', 'HUB-SG-REG', 'HUB-HN-REG', '51C-889.22', 'Trần Văn Hùng',    'IN_TRANSIT', now() - INTERVAL '5 hours',       NULL::timestamptz),
        ('62000000-0000-0000-0000-000000000002', 'TRIP-DEMO-02', 'HUB-SG-REG', 'HUB-HN-REG', '51C-774.10', 'Nguyễn Thành Đạt', 'ARRIVED',    now() - INTERVAL '1 day 16 hours', now() - INTERVAL '1 day 12 hours')
) AS v(id, code, origin_code, dest_code, vehicle_plate, driver_name, status, departed_at, arrived_at)
JOIN hubs oh ON oh.code = v.origin_code
JOIN hubs dh ON dh.code = v.dest_code
ON CONFLICT DO NOTHING;

INSERT INTO manifests (id, code, trip_id, origin_hub_id, dest_hub_id, status, created_by, received_by, version, sealed_at, received_at)
SELECT v.id::uuid, v.code, t.id, oh.id, dh.id, v.status, cu.id, ru.id, 0, v.sealed_at, v.received_at
FROM (
    VALUES
        ('63000000-0000-0000-0000-000000000001', 'MF-DEMO-01', 'TRIP-DEMO-01', 'HUB-SG-REG', 'HUB-HN-REG', 'IN_TRANSIT', 'ryan.huuhuynh.hsg@dispatcher.com', NULL,                               now() - INTERVAL '5 hours 30 minutes', NULL::timestamptz),
        ('63000000-0000-0000-0000-000000000002', 'MF-DEMO-02', 'TRIP-DEMO-02', 'HUB-SG-REG', 'HUB-HN-REG', 'RECEIVED',   'ryan.huuhuynh.hsg@dispatcher.com', 'ryan.huuhuynh.hhn@dispatcher.com', now() - INTERVAL '1 day 17 hours',     now() - INTERVAL '1 day 12 hours')
) AS v(id, code, trip_code, origin_code, dest_code, status, created_by_email, received_by_email, sealed_at, received_at)
JOIN trips t ON t.code = v.trip_code
JOIN hubs oh ON oh.code = v.origin_code
JOIN hubs dh ON dh.code = v.dest_code
JOIN users cu ON cu.email = v.created_by_email
LEFT JOIN users ru ON ru.email = v.received_by_email
ON CONFLICT DO NOTHING;

INSERT INTO manifest_items (id, manifest_id, shipment_id, scan_out_at, scan_in_at, is_missing, is_extra)
SELECT v.id::uuid, m.id, s.id, v.scan_out_at, v.scan_in_at, FALSE, FALSE
FROM (
    VALUES
        ('64000000-0000-0000-0000-000000000001', 'MF-DEMO-01', 'LXDEMO0006', now() - INTERVAL '5 hours 30 minutes', NULL::timestamptz),
        ('64000000-0000-0000-0000-000000000002', 'MF-DEMO-02', 'LXDEMO0015', now() - INTERVAL '1 day 17 hours',     now() - INTERVAL '1 day 12 hours')
) AS v(id, manifest_code, tracking_code, scan_out_at, scan_in_at)
JOIN manifests m ON m.code = v.manifest_code
JOIN shipments s ON s.tracking_code = v.tracking_code
ON CONFLICT DO NOTHING;

-- =============================================================================
-- 10. VRPTW OPTIMIZATION BATCH, DISPATCH ROUTES & DELIVERY STOPS (V15 & V18)
-- =============================================================================
INSERT INTO optimization_batches (
    id, hub_id, route_date, solver_status,
    baseline_distance_km, optimized_distance_km,
    assigned_orders, unassigned_orders, vehicles_used,
    total_duration_minutes, time_window_violations,
    shift_start_time, unassigned_shipments_json,
    created_by, created_at
)
SELECT
    '71000000-0000-0000-0000-000000000001'::uuid,
    h.id,
    CURRENT_DATE,
    'OPTIMAL',
    14.80,
    9.60,
    3,
    0,
    1,
    42,
    0,
    '08:00',
    '[]',
    u.id,
    now() - INTERVAL '4 hours'
FROM hubs h
JOIN users u ON u.email = 'ryan.huuhuynh@dispatcher.com'
WHERE h.code = 'BC-SG-Q1'
ON CONFLICT DO NOTHING;

INSERT INTO dispatch_routes (
    id, optimization_batch_id, hub_id, shipper_id, route_date, status,
    optimized_distance_km, total_parcels, total_weight_gram
)
SELECT v.id::uuid, ob.id, h.id, u.id, v.route_date, v.status, v.optimized_distance_km::numeric(10,2), v.total_parcels, v.total_weight_gram
FROM (
    VALUES
        ('72000000-0000-0000-0000-000000000001', '71000000-0000-0000-0000-000000000001', 'BC-SG-Q1', 'ryan.huuhuynh@shipper.com',    CURRENT_DATE,     'IN_PROGRESS', 9.60, 3, 2300),
        ('72000000-0000-0000-0000-000000000002', NULL,                                   'BC-HN-CG', 'ryan.huuhuynh.hn@shipper.com', CURRENT_DATE - 1, 'HANDED_OVER', NULL, 1, 1000),
        ('72000000-0000-0000-0000-000000000003', NULL,                                   'BC-SG-Q1', 'ryan.huuhuynh@shipper.com',    CURRENT_DATE - 3, 'HANDED_OVER', NULL, 1,  900)
) AS v(id, batch_id, hub_code, shipper_email, route_date, status, optimized_distance_km, total_parcels, total_weight_gram)
LEFT JOIN optimization_batches ob ON ob.id = v.batch_id::uuid
JOIN hubs h ON h.code = v.hub_code
JOIN users u ON u.email = v.shipper_email
ON CONFLICT DO NOTHING;

INSERT INTO delivery_stops (
    id, route_id, shipment_id, stop_sequence, planned_eta_minutes,
    time_window_start_min, time_window_end_min, actual_arrival_at,
    pod_image_url, pod_receiver_signature, failure_reason_code, stop_status
)
SELECT v.id::uuid, dr.id, s.id, v.stop_sequence, v.eta, v.tw_start, v.tw_end, v.actual_arrival_at, NULL, NULL, NULL, v.stop_status
FROM (
    VALUES
        ('73000000-0000-0000-0000-000000000001', '72000000-0000-0000-0000-000000000001', 'LXDEMO0014', 1, 560, 540,  720, now() - INTERVAL '2 hours',       'DELIVERED'),
        ('73000000-0000-0000-0000-000000000002', '72000000-0000-0000-0000-000000000001', 'LXDEMO0011', 2, 600, 480,  720, now() - INTERVAL '30 minutes',    'ARRIVED'),
        ('73000000-0000-0000-0000-000000000003', '72000000-0000-0000-0000-000000000001', 'LXDEMO0012', 3, 800, 780, 1020, NULL::timestamptz,                'PENDING'),
        ('73000000-0000-0000-0000-000000000004', '72000000-0000-0000-0000-000000000002', 'LXDEMO0015', 1, 570, 540,  720, now() - INTERVAL '1 day 6 hours', 'DELIVERED'),
        ('73000000-0000-0000-0000-000000000005', '72000000-0000-0000-0000-000000000003', 'LXDEMO0016', 1, 580, 540,  720, now() - INTERVAL '3 days 6 hours','DELIVERED')
) AS v(id, route_id, tracking_code, stop_sequence, eta, tw_start, tw_end, actual_arrival_at, stop_status)
JOIN dispatch_routes dr ON dr.id = v.route_id::uuid
JOIN shipments s ON s.tracking_code = v.tracking_code
ON CONFLICT DO NOTHING;

-- =============================================================================
-- 11. COD LEDGER, SHIFT HANDOVERS (V14) & MAKER-CHECKER SETTLEMENT (V16)
-- =============================================================================
INSERT INTO shift_handovers (
    id, shipper_id, hub_id, received_by_staff_id, shift_date,
    total_cod_expected, total_cod_remitted, total_failed_parcels_returned,
    status, version, created_at, confirmed_at, discrepancy_reason,
    recovered_amount, recovery_status
)
SELECT
    v.id::uuid, su.id, h.id, au.id, v.shift_date,
    v.expected::numeric(15,2), v.remitted::numeric(15,2), 0,
    'CONFIRMED', 1, v.created_at, v.confirmed_at, NULL,
    0.00, 'NONE'
FROM (
    VALUES
        ('82000000-0000-0000-0000-000000000001', 'ryan.huuhuynh@shipper.com',    'BC-SG-Q1', 'ryan.huuhuynh.sg1@accountant.com', CURRENT_DATE - 3, 1200000.00, 1200000.00, now() - INTERVAL '3 days 2 hours', now() - INTERVAL '3 days 1 hour'),
        ('82000000-0000-0000-0000-000000000002', 'ryan.huuhuynh.hn@shipper.com', 'BC-HN-CG', 'ryan.huuhuynh.hn@accountant.com',  CURRENT_DATE - 1,  998000.00,  998000.00, now() - INTERVAL '1 day 2 hours',  now() - INTERVAL '1 day 1 hour')
) AS v(id, shipper_email, hub_code, accountant_email, shift_date, expected, remitted, created_at, confirmed_at)
JOIN users su ON su.email = v.shipper_email
JOIN hubs h ON h.code = v.hub_code
JOIN users au ON au.email = v.accountant_email
ON CONFLICT DO NOTHING;

-- Maker (ryan_accountant) != Checker/Payer (ryan_accountant_central2) per V16
INSERT INTO settlement_batches (
    id, code, shop_id,
    total_cod_collected, total_shipping_fee_deducted, total_return_fee_deducted,
    previous_debt_deducted, net_payout_amount, status,
    created_by, confirmed_by, confirmed_at, paid_by, paid_at,
    payment_reference, version, created_at
)
SELECT
    '83000000-0000-0000-0000-000000000001'::uuid,
    'SB-DEMO-001',
    shop_u.id,
    1200000.00, 24000.00, 0.00,
    0.00, 1176000.00, 'PAID',
    maker_u.id, checker_u.id, now() - INTERVAL '2 days 1 hour', checker_u.id, now() - INTERVAL '2 days',
    'VCB-DEMO-001', 2, now() - INTERVAL '2 days 2 hours'
FROM users shop_u
JOIN users maker_u ON maker_u.email = 'ryan.huuhuynh@accountant.com'
JOIN users checker_u ON checker_u.email = 'ryan.huuhuynh.central2@accountant.com'
WHERE shop_u.email = 'ryan.huuhuynh@shop.com'
ON CONFLICT DO NOTHING;

INSERT INTO settlement_batch_items (
    id, settlement_batch_id, shipment_id, cod_amount, shipping_fee_deducted, return_fee_deducted, created_at
)
SELECT
    '84000000-0000-0000-0000-000000000001'::uuid,
    sb.id, s.id, 1200000.00, 24000.00, 0.00, now() - INTERVAL '2 days 2 hours'
FROM settlement_batches sb
JOIN shipments s ON s.tracking_code = 'LXDEMO0016'
WHERE sb.code = 'SB-DEMO-001'
ON CONFLICT DO NOTHING;

-- Append-only COD transactions (inserted before shift_handover_items)
INSERT INTO cod_transactions (
    id, shipment_id, shop_id, shipper_id, tx_type, amount, shipping_fee_collected,
    direction, shift_handover_id, settlement_batch_id, actor_id, reason, related_tx_id, created_at
)
SELECT
    v.id::uuid, s.id, s.shop_id, sh_u.id, v.tx_type, v.amount::numeric(15,2), v.fee::numeric(15,2),
    NULL, ho.id, sb.id, act_u.id, v.reason, NULL, v.created_at
FROM (
    VALUES
        -- LXDEMO0016: collected -> remitted -> settled PAID
        ('85000000-0000-0000-0000-000000000001', 'LXDEMO0016', 'ryan.huuhuynh@shipper.com',    'COLLECTED_FROM_RECEIVER', 1200000.00,     0.00, NULL,                                   NULL,          'ryan.huuhuynh@shipper.com',              NULL,               now() - INTERVAL '3 days 6 hours'),
        ('85000000-0000-0000-0000-000000000002', 'LXDEMO0016', 'ryan.huuhuynh@shipper.com',    'REMITTED_TO_HUB',         1200000.00,     0.00, '82000000-0000-0000-0000-000000000001', NULL,          'ryan.huuhuynh.sg1@accountant.com',       NULL,               now() - INTERVAL '3 days 1 hour'),
        ('85000000-0000-0000-0000-000000000003', 'LXDEMO0016', NULL,                           'SETTLED_TO_SHOP',         1200000.00,     0.00, NULL,                                   'SB-DEMO-001', 'ryan.huuhuynh.central2@accountant.com',  'CK: VCB-DEMO-001', now() - INTERVAL '2 days'),
        -- LXDEMO0015: collected -> remitted (ready for Central Accountant settlement)
        ('85000000-0000-0000-0000-000000000004', 'LXDEMO0015', 'ryan.huuhuynh.hn@shipper.com', 'COLLECTED_FROM_RECEIVER',  998000.00, 48000.00, NULL,                                   NULL,          'ryan.huuhuynh.hn@shipper.com',           NULL,               now() - INTERVAL '1 day 6 hours'),
        ('85000000-0000-0000-0000-000000000005', 'LXDEMO0015', 'ryan.huuhuynh.hn@shipper.com', 'REMITTED_TO_HUB',          998000.00, 48000.00, '82000000-0000-0000-0000-000000000002', NULL,          'ryan.huuhuynh.hn@accountant.com',        NULL,               now() - INTERVAL '1 day 1 hour'),
        -- LXDEMO0014: collected (pending shipper shift handover at BC-SG-Q1)
        ('85000000-0000-0000-0000-000000000006', 'LXDEMO0014', 'ryan.huuhuynh@shipper.com',    'COLLECTED_FROM_RECEIVER',  600000.00,     0.00, NULL,                                   NULL,          'ryan.huuhuynh@shipper.com',              NULL,               now() - INTERVAL '2 hours')
) AS v(id, tracking_code, shipper_email, tx_type, amount, fee, handover_id, batch_code, actor_email, reason, created_at)
JOIN shipments s ON s.tracking_code = v.tracking_code
LEFT JOIN users sh_u ON sh_u.email = v.shipper_email
LEFT JOIN shift_handovers ho ON ho.id = v.handover_id::uuid
LEFT JOIN settlement_batches sb ON sb.code = v.batch_code
LEFT JOIN users act_u ON act_u.email = v.actor_email
ON CONFLICT DO NOTHING;

-- V14 immutable shift_handover_items (sums match shift_handovers.total_cod_expected exactly)
INSERT INTO shift_handover_items (id, shift_handover_id, shipment_id, collected_tx_id, created_at)
SELECT v.id::uuid, ho.id, s.id, ct.id, v.created_at
FROM (
    VALUES
        ('86000000-0000-0000-0000-000000000001', '82000000-0000-0000-0000-000000000001', 'LXDEMO0016', now() - INTERVAL '3 days 2 hours'),
        ('86000000-0000-0000-0000-000000000002', '82000000-0000-0000-0000-000000000002', 'LXDEMO0015', now() - INTERVAL '1 day 2 hours')
) AS v(id, handover_id, tracking_code, created_at)
JOIN shift_handovers ho ON ho.id = v.handover_id::uuid
JOIN shipments s ON s.tracking_code = v.tracking_code
JOIN cod_transactions ct ON ct.shipment_id = s.id AND ct.tx_type = 'COLLECTED_FROM_RECEIVER'
ON CONFLICT DO NOTHING;

-- =============================================================================
-- 12. PRIVACY AUDIT LOGS & PII-FREE OUTBOX EVENTS
-- =============================================================================
INSERT INTO data_access_audit_logs (id, actor_user_id, shipment_id, field_accessed, purpose, ip_address, accessed_at)
SELECT v.id::uuid, u.id, s.id, v.field_accessed, v.purpose, '127.0.0.1', v.accessed_at
FROM (
    VALUES
        ('91000000-0000-0000-0000-000000000001', 'ryan.huuhuynh@shipper.com', 'LXDEMO0002', 'SENDER_PHONE',     'SHIPPER_VIEW_PICKUP_ASSIGNED',  now() - INTERVAL '2 hours 50 minutes'),
        ('91000000-0000-0000-0000-000000000002', 'ryan.huuhuynh@shipper.com', 'LXDEMO0002', 'SENDER_ADDRESS',   'SHIPPER_VIEW_PICKUP_ASSIGNED',  now() - INTERVAL '2 hours 50 minutes'),
        ('91000000-0000-0000-0000-000000000003', 'ryan.huuhuynh@shipper.com', 'LXDEMO0011', 'RECEIVER_PHONE',   'SHIPPER_VIEW_OUT_FOR_DELIVERY', now() - INTERVAL '2 hours 30 minutes'),
        ('91000000-0000-0000-0000-000000000004', 'ryan.huuhuynh@shipper.com', 'LXDEMO0011', 'RECEIVER_ADDRESS', 'SHIPPER_VIEW_OUT_FOR_DELIVERY', now() - INTERVAL '2 hours 30 minutes')
) AS v(id, actor_email, tracking_code, field_accessed, purpose, accessed_at)
JOIN users u ON u.email = v.actor_email
JOIN shipments s ON s.tracking_code = v.tracking_code
ON CONFLICT DO NOTHING;

-- Strictly NO PII (no names, phones, or street addresses) in outbox_events.payload
INSERT INTO outbox_events (id, aggregate_type, aggregate_id, event_type, payload, status, retry_count, created_at, published_at)
SELECT
    v.id::uuid,
    'SHIPMENT',
    s.id,
    'SHIPMENT_STATUS_DELIVERED',
    json_build_object(
        'shipmentId', s.id::text,
        'trackingCode', s.tracking_code,
        'status', 'DELIVERED',
        'hubId', s.dest_hub_id::text,
        'reasonCode', 'DELIVERED',
        'occurredAt', to_char(s.delivered_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    )::text,
    'PUBLISHED',
    0,
    s.delivered_at,
    s.delivered_at
FROM (
    VALUES
        ('92000000-0000-0000-0000-000000000001', 'LXDEMO0014'),
        ('92000000-0000-0000-0000-000000000002', 'LXDEMO0015')
) AS v(id, tracking_code)
JOIN shipments s ON s.tracking_code = v.tracking_code AND s.delivered_at IS NOT NULL
ON CONFLICT DO NOTHING;

COMMIT;
