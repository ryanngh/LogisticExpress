-- V14__create_shift_handover_items.sql
-- Links each COD shipment/collection transaction immutably to exactly one shift handover
-- so shortage handovers (DISCREPANCY with remitted < expected) can defer REMITTED_TO_HUB
-- until full recovery without allowing double-handover or premature settlement.

CREATE TABLE shift_handover_items
(
    id                UUID           NOT NULL DEFAULT gen_random_uuid(),
    shift_handover_id UUID           NOT NULL,
    shipment_id       UUID           NOT NULL,
    collected_tx_id   UUID           NOT NULL,
    created_at        TIMESTAMPTZ(0) NOT NULL DEFAULT now(),

    CONSTRAINT pk_shift_handover_items PRIMARY KEY (id),
    CONSTRAINT uq_shift_handover_items_shipment UNIQUE (shipment_id),
    CONSTRAINT uq_shift_handover_items_collected_tx UNIQUE (collected_tx_id),
    CONSTRAINT fk_shi_shift_handover_id
        FOREIGN KEY (shift_handover_id) REFERENCES shift_handovers (id),
    CONSTRAINT fk_shi_shipment_id
        FOREIGN KEY (shipment_id) REFERENCES shipments (id),
    CONSTRAINT fk_shi_collected_tx_id
        FOREIGN KEY (collected_tx_id) REFERENCES cod_transactions (id)
);

CREATE INDEX idx_shi_shift_handover_id
    ON shift_handover_items (shift_handover_id, created_at ASC);

CREATE OR REPLACE FUNCTION trg_shift_handover_items_prevent_mutation()
    RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'shift_handover_items is append-only: updates and deletes are prohibited';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_shift_handover_items_append_only
    BEFORE UPDATE OR DELETE
    ON shift_handover_items
    FOR EACH ROW EXECUTE FUNCTION trg_shift_handover_items_prevent_mutation();

DO $$
DECLARE
    v_bad RECORD;
BEGIN
    -- Pre-check 1: Every REMITTED_TO_HUB bound to a handover must have a matching COLLECTED_FROM_RECEIVER
    SELECT r.id AS remitted_id, r.shipment_id, r.shift_handover_id
    INTO v_bad
    FROM cod_transactions r
    LEFT JOIN cod_transactions c
      ON c.shipment_id = r.shipment_id
     AND c.tx_type = 'COLLECTED_FROM_RECEIVER'
    WHERE r.tx_type = 'REMITTED_TO_HUB'
      AND r.shift_handover_id IS NOT NULL
      AND c.id IS NULL
    LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'V14 backfill failed: REMITTED_TO_HUB id=% (shipment_id=%, shift_handover_id=%) has no matching COLLECTED_FROM_RECEIVER',
            v_bad.remitted_id, v_bad.shipment_id, v_bad.shift_handover_id;
    END IF;

    -- Pre-check 2: No duplicate shipment_id across historical REMITTED_TO_HUB rows
    SELECT r.shipment_id, COUNT(*) AS cnt
    INTO v_bad
    FROM cod_transactions r
    WHERE r.tx_type = 'REMITTED_TO_HUB'
      AND r.shift_handover_id IS NOT NULL
    GROUP BY r.shipment_id
    HAVING COUNT(*) > 1
    LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'V14 backfill failed: duplicate REMITTED_TO_HUB rows (%) for shipment_id=%',
            v_bad.cnt, v_bad.shipment_id;
    END IF;

    -- Pre-check 3: No duplicate COLLECTED_FROM_RECEIVER rows for the same shipment_id
    SELECT c.shipment_id, COUNT(*) AS cnt
    INTO v_bad
    FROM cod_transactions c
    WHERE c.tx_type = 'COLLECTED_FROM_RECEIVER'
    GROUP BY c.shipment_id
    HAVING COUNT(*) > 1
    LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'V14 backfill failed: duplicate COLLECTED_FROM_RECEIVER rows (%) for shipment_id=%',
            v_bad.cnt, v_bad.shipment_id;
    END IF;

    -- Backfill 1: Historical handovers that already wrote REMITTED_TO_HUB (strict insert, no ON CONFLICT DO NOTHING)
    INSERT INTO shift_handover_items (shift_handover_id, shipment_id, collected_tx_id, created_at)
    SELECT r.shift_handover_id,
           r.shipment_id,
           c.id,
           r.created_at
    FROM cod_transactions r
    JOIN cod_transactions c
      ON c.shipment_id = r.shipment_id
     AND c.tx_type = 'COLLECTED_FROM_RECEIVER'
    WHERE r.tx_type = 'REMITTED_TO_HUB'
      AND r.shift_handover_id IS NOT NULL;

    -- Pre-check 4: Candidate rows for OPEN handovers must not collide with already-backfilled shipments
    -- Matches CodLedgerService.openShiftHandoverInTx + hub alignment + 1s TIMESTAMPTZ(0) rounding tolerance
    SELECT sh.id AS handover_id, c.shipment_id
    INTO v_bad
    FROM shift_handovers sh
    JOIN staff_profiles sp
      ON sp.user_id = sh.shipper_id
     AND sp.hub_id = sh.hub_id
    JOIN cod_transactions c
      ON c.shipper_id = sh.shipper_id
     AND c.tx_type = 'COLLECTED_FROM_RECEIVER'
     AND c.created_at <= sh.created_at + INTERVAL '1 second'
    JOIN shipments s
      ON s.id = c.shipment_id
     AND s.current_status = 'DELIVERED'
     AND (s.dest_hub_id IS NULL OR s.dest_hub_id = sh.hub_id)
    JOIN shift_handover_items existing
      ON existing.shipment_id = c.shipment_id
    WHERE sh.status = 'OPEN'
      AND NOT EXISTS (
          SELECT 1 FROM cod_transactions r
          WHERE r.shipment_id = c.shipment_id
            AND r.tx_type = 'REMITTED_TO_HUB'
      )
    LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'V14 backfill failed: OPEN shift_handover id=% collides with already bound shipment_id=%',
            v_bad.handover_id, v_bad.shipment_id;
    END IF;

    -- Pre-check 5: No candidate shipment may match multiple OPEN handovers
    SELECT c.shipment_id, COUNT(DISTINCT sh.id) AS cnt
    INTO v_bad
    FROM shift_handovers sh
    JOIN staff_profiles sp
      ON sp.user_id = sh.shipper_id
     AND sp.hub_id = sh.hub_id
    JOIN cod_transactions c
      ON c.shipper_id = sh.shipper_id
     AND c.tx_type = 'COLLECTED_FROM_RECEIVER'
     AND c.created_at <= sh.created_at + INTERVAL '1 second'
    JOIN shipments s
      ON s.id = c.shipment_id
     AND s.current_status = 'DELIVERED'
     AND (s.dest_hub_id IS NULL OR s.dest_hub_id = sh.hub_id)
    WHERE sh.status = 'OPEN'
      AND NOT EXISTS (
          SELECT 1 FROM cod_transactions r
          WHERE r.shipment_id = c.shipment_id
            AND r.tx_type = 'REMITTED_TO_HUB'
      )
    GROUP BY c.shipment_id
    HAVING COUNT(DISTINCT sh.id) > 1
    LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'V14 backfill failed: shipment_id=% matches multiple (%) OPEN shift_handovers',
            v_bad.shipment_id, v_bad.cnt;
    END IF;

    -- Backfill 2: Currently OPEN handovers (strict insert, no ON CONFLICT DO NOTHING)
    INSERT INTO shift_handover_items (shift_handover_id, shipment_id, collected_tx_id, created_at)
    SELECT sh.id,
           c.shipment_id,
           c.id,
           sh.created_at
    FROM shift_handovers sh
    JOIN staff_profiles sp
      ON sp.user_id = sh.shipper_id
     AND sp.hub_id = sh.hub_id
    JOIN cod_transactions c
      ON c.shipper_id = sh.shipper_id
     AND c.tx_type = 'COLLECTED_FROM_RECEIVER'
     AND c.created_at <= sh.created_at + INTERVAL '1 second'
    JOIN shipments s
      ON s.id = c.shipment_id
     AND s.current_status = 'DELIVERED'
     AND (s.dest_hub_id IS NULL OR s.dest_hub_id = sh.hub_id)
    WHERE sh.status = 'OPEN'
      AND NOT EXISTS (
          SELECT 1 FROM cod_transactions r
          WHERE r.shipment_id = c.shipment_id
            AND r.tx_type = 'REMITTED_TO_HUB'
      );

    -- Post-check: Reconcile sum of backfilled items against total_cod_expected for every shift handover
    SELECT sh.id,
           sh.status,
           sh.total_cod_expected,
           COALESCE(SUM(c.amount), 0)::NUMERIC(15, 2) AS items_sum
    INTO v_bad
    FROM shift_handovers sh
    LEFT JOIN shift_handover_items shi
      ON shi.shift_handover_id = sh.id
    LEFT JOIN cod_transactions c
      ON c.id = shi.collected_tx_id
    GROUP BY sh.id, sh.status, sh.total_cod_expected
    HAVING COALESCE(SUM(c.amount), 0)::NUMERIC(15, 2) <> sh.total_cod_expected
    LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'V14 backfill mismatch on shift_handover id=% (status=%): total_cod_expected=%, items_sum=%',
            v_bad.id, v_bad.status, v_bad.total_cod_expected, v_bad.items_sum;
    END IF;
END;
$$;
