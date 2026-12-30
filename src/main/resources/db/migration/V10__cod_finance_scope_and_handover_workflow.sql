-- V10__cod_finance_scope_and_handover_workflow.sql

-- 1. Staff Profiles: Explicit FinanceScope ('HUB' | 'CENTRAL') and nullable hub_id for CENTRAL accountants
ALTER TABLE staff_profiles
    ALTER COLUMN hub_id DROP NOT NULL;

ALTER TABLE staff_profiles
    ADD COLUMN IF NOT EXISTS finance_scope VARCHAR(20);

ALTER TABLE staff_profiles
    DROP CONSTRAINT IF EXISTS ck_staff_profiles_finance_scope;

ALTER TABLE staff_profiles
    ADD CONSTRAINT ck_staff_profiles_finance_scope
        CHECK (finance_scope IS NULL OR finance_scope IN ('HUB', 'CENTRAL'));

CREATE INDEX IF NOT EXISTS idx_staff_profiles_finance_scope
    ON staff_profiles (finance_scope);

-- Backfill existing ROLE_ACCOUNTANT staff profiles safely without inferring CENTRAL from NULL
UPDATE staff_profiles sp
SET finance_scope = 'HUB'
FROM user_app_roles r, hubs h
WHERE r.user_id = sp.user_id
  AND r.role = 'ROLE_ACCOUNTANT'
  AND sp.finance_scope IS NULL
  AND sp.hub_id = h.id
  AND h.level = 'LOCAL_POST_OFFICE';

UPDATE staff_profiles sp
SET finance_scope = 'CENTRAL',
    hub_id = NULL,
    updated_at = now()
FROM user_app_roles r, hubs h
WHERE r.user_id = sp.user_id
  AND r.role = 'ROLE_ACCOUNTANT'
  AND sp.finance_scope IS NULL
  AND sp.hub_id = h.id
  AND h.level = 'REGIONAL_HUB';


-- 2. Shift Handovers: Allow multiple handovers per day/shift, add confirmed_at & discrepancy support
ALTER TABLE shift_handovers
    DROP CONSTRAINT IF EXISTS uq_shift_handovers_shipper_date;

ALTER TABLE shift_handovers
    ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ(0);

ALTER TABLE shift_handovers
    ADD COLUMN IF NOT EXISTS discrepancy_reason TEXT;

-- Backfill confirmed_at for existing CONFIRMED handovers before tightening CHECK constraint
UPDATE shift_handovers
SET confirmed_at = created_at
WHERE status = 'CONFIRMED'
  AND confirmed_at IS NULL;

ALTER TABLE shift_handovers
    DROP CONSTRAINT IF EXISTS ck_shift_handovers_status;

ALTER TABLE shift_handovers
    ADD CONSTRAINT ck_shift_handovers_status
        CHECK (status IN ('OPEN', 'CONFIRMED', 'DISCREPANCY'));

ALTER TABLE shift_handovers
    DROP CONSTRAINT IF EXISTS ck_shift_handovers_confirmed_staff;

ALTER TABLE shift_handovers
    ADD CONSTRAINT ck_shift_handovers_confirmed_staff
        CHECK (
            (status = 'OPEN'
                AND received_by_staff_id IS NULL
                AND confirmed_at IS NULL
                AND discrepancy_reason IS NULL)
            OR (status = 'CONFIRMED'
                AND received_by_staff_id IS NOT NULL
                AND confirmed_at IS NOT NULL
                AND total_cod_remitted = total_cod_expected)
            OR (status = 'DISCREPANCY'
                AND received_by_staff_id IS NOT NULL
                AND confirmed_at IS NOT NULL
                AND total_cod_remitted <> total_cod_expected
                AND NULLIF(BTRIM(discrepancy_reason), '') IS NOT NULL)
        );

CREATE INDEX IF NOT EXISTS idx_shift_handovers_hub_created
    ON shift_handovers (hub_id, created_at DESC);
