-- V12__business_logic_hardening.sql

-- 1. A2: Shipper shift discrepancy shortage tracking & append-only recovery ledger
ALTER TABLE shift_handovers
    ADD COLUMN IF NOT EXISTS recovered_amount NUMERIC(15, 2) NOT NULL DEFAULT 0;

ALTER TABLE shift_handovers
    ADD COLUMN IF NOT EXISTS recovery_status VARCHAR(30) NOT NULL DEFAULT 'NONE';

UPDATE shift_handovers
SET recovery_status = 'PENDING_RECOVERY'
WHERE status = 'DISCREPANCY'
  AND total_cod_remitted < total_cod_expected
  AND recovery_status = 'NONE';

ALTER TABLE shift_handovers
    DROP CONSTRAINT IF EXISTS ck_shift_handovers_recovered_amount;

ALTER TABLE shift_handovers
    ADD CONSTRAINT ck_shift_handovers_recovered_amount
        CHECK (recovered_amount >= 0);

ALTER TABLE shift_handovers
    DROP CONSTRAINT IF EXISTS ck_shift_handovers_recovery_status;

ALTER TABLE shift_handovers
    ADD CONSTRAINT ck_shift_handovers_recovery_status
        CHECK (recovery_status IN ('NONE', 'PENDING_RECOVERY', 'RECOVERED'));

ALTER TABLE shift_handovers
    DROP CONSTRAINT IF EXISTS ck_shift_handovers_recovered_within_shortage;

ALTER TABLE shift_handovers
    ADD CONSTRAINT ck_shift_handovers_recovered_within_shortage
        CHECK (recovered_amount <= GREATEST(total_cod_expected - total_cod_remitted, 0));

CREATE TABLE IF NOT EXISTS shift_handover_recoveries
(
    id                   UUID           NOT NULL DEFAULT gen_random_uuid(),
    shift_handover_id    UUID           NOT NULL,
    shipper_id           UUID           NOT NULL,
    hub_id               UUID           NOT NULL,
    amount               NUMERIC(15, 2) NOT NULL,
    received_by_staff_id UUID           NOT NULL,
    note                 TEXT,
    idempotency_key      VARCHAR(100),
    created_at           TIMESTAMPTZ(0) NOT NULL DEFAULT now(),

    CONSTRAINT pk_shift_handover_recoveries PRIMARY KEY (id),
    CONSTRAINT fk_shr_shift_handover_id
        FOREIGN KEY (shift_handover_id) REFERENCES shift_handovers (id),
    CONSTRAINT fk_shr_shipper_id
        FOREIGN KEY (shipper_id) REFERENCES users (id),
    CONSTRAINT fk_shr_hub_id
        FOREIGN KEY (hub_id) REFERENCES hubs (id),
    CONSTRAINT fk_shr_received_by_staff_id
        FOREIGN KEY (received_by_staff_id) REFERENCES users (id),
    CONSTRAINT ck_shr_amount_positive
        CHECK (amount > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_shift_handover_recoveries_idem
    ON shift_handover_recoveries (shift_handover_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_shr_handover_created
    ON shift_handover_recoveries (shift_handover_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_shr_shipper_created
    ON shift_handover_recoveries (shipper_id, created_at DESC);

CREATE OR REPLACE FUNCTION trg_shift_handover_recoveries_prevent_mutation()
    RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'shift_handover_recoveries is append-only: updates and deletes are prohibited';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_shift_handover_recoveries_append_only ON shift_handover_recoveries;

CREATE TRIGGER trg_shift_handover_recoveries_append_only
    BEFORE UPDATE OR DELETE
    ON shift_handover_recoveries
    FOR EACH ROW EXECUTE FUNCTION trg_shift_handover_recoveries_prevent_mutation();


-- 2. A3: Persist bank payment reference directly on settlement_batches
ALTER TABLE settlement_batches
    ADD COLUMN IF NOT EXISTS payment_reference VARCHAR(100);

UPDATE settlement_batches sb
SET payment_reference = src.ref
FROM (
    SELECT DISTINCT ON (settlement_batch_id)
        settlement_batch_id,
        LEFT(BTRIM(SUBSTRING(reason FROM 5)), 100) AS ref
    FROM cod_transactions
    WHERE tx_type = 'SETTLED_TO_SHOP'
      AND settlement_batch_id IS NOT NULL
      AND reason LIKE 'CK: %'
    ORDER BY settlement_batch_id, created_at ASC
) src
WHERE sb.id = src.settlement_batch_id
  AND sb.payment_reference IS NULL
  AND NULLIF(src.ref, '') IS NOT NULL;


-- 3. B2 & C3: Allow CANCELLED dispatch_routes and nullable distance for manual routes
ALTER TABLE dispatch_routes
    DROP CONSTRAINT IF EXISTS ck_dispatch_routes_status;

ALTER TABLE dispatch_routes
    ADD CONSTRAINT ck_dispatch_routes_status
        CHECK (status IN ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'HANDED_OVER', 'CANCELLED'));

ALTER TABLE dispatch_routes
    ALTER COLUMN optimized_distance_km DROP NOT NULL;

ALTER TABLE dispatch_routes
    ALTER COLUMN optimized_distance_km DROP DEFAULT;

ALTER TABLE dispatch_routes
    DROP CONSTRAINT IF EXISTS ck_dispatch_routes_optimized_distance_km;

ALTER TABLE dispatch_routes
    ADD CONSTRAINT ck_dispatch_routes_optimized_distance_km
        CHECK (optimized_distance_km IS NULL OR optimized_distance_km >= 0);

UPDATE dispatch_routes
SET optimized_distance_km = NULL
WHERE optimization_batch_id IS NULL
  AND optimized_distance_km = 0;


-- 4. B3: Manifest CANCELLED status and missing-parcel resolution audit columns
ALTER TABLE manifests
    DROP CONSTRAINT IF EXISTS ck_manifests_status;

ALTER TABLE manifests
    ADD CONSTRAINT ck_manifests_status
        CHECK (status IN ('OPEN', 'SEALED', 'IN_TRANSIT', 'RECEIVED', 'DISCREPANCY', 'CANCELLED'));

ALTER TABLE manifest_items
    ADD COLUMN IF NOT EXISTS resolution_action VARCHAR(40);

ALTER TABLE manifest_items
    ADD COLUMN IF NOT EXISTS resolution_note TEXT;

ALTER TABLE manifest_items
    ADD COLUMN IF NOT EXISTS resolved_by UUID;

ALTER TABLE manifest_items
    ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ(0);

ALTER TABLE manifest_items
    DROP CONSTRAINT IF EXISTS fk_manifest_items_resolved_by;

ALTER TABLE manifest_items
    ADD CONSTRAINT fk_manifest_items_resolved_by
        FOREIGN KEY (resolved_by) REFERENCES users (id);


-- 5. B6: Deterministic ordering sequence for tracking_events
ALTER TABLE tracking_events
    ADD COLUMN IF NOT EXISTS event_seq BIGSERIAL NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tracking_events_shipment_occurred_seq
    ON tracking_events (shipment_id, occurred_at ASC, event_seq ASC);
