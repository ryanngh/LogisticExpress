-- V6__create_cod_and_settlement_schema.sql

-- 1. Shift Handovers
CREATE TABLE shift_handovers
(
    id                           UUID           NOT NULL DEFAULT gen_random_uuid(),
    shipper_id                   UUID           NOT NULL,
    hub_id                       UUID           NOT NULL,
    received_by_staff_id         UUID,
    shift_date                   DATE           NOT NULL,
    total_cod_expected           NUMERIC(15, 2) NOT NULL DEFAULT 0,
    total_cod_remitted           NUMERIC(15, 2) NOT NULL DEFAULT 0,
    total_failed_parcels_returned INTEGER       NOT NULL DEFAULT 0,
    status                       VARCHAR(20)    NOT NULL DEFAULT 'OPEN',
    version                      BIGINT         NOT NULL DEFAULT 0,
    created_at                   TIMESTAMPTZ(0) NOT NULL DEFAULT now(),

    CONSTRAINT pk_shift_handovers PRIMARY KEY (id),
    CONSTRAINT uq_shift_handovers_shipper_date UNIQUE (shipper_id, shift_date),
    CONSTRAINT fk_shift_handovers_shipper_id
        FOREIGN KEY (shipper_id) REFERENCES users (id),
    CONSTRAINT fk_shift_handovers_hub_id
        FOREIGN KEY (hub_id) REFERENCES hubs (id),
    CONSTRAINT fk_shift_handovers_received_by_staff_id
        FOREIGN KEY (received_by_staff_id) REFERENCES users (id),

    CONSTRAINT ck_shift_handovers_total_cod_expected
        CHECK (total_cod_expected >= 0),
    CONSTRAINT ck_shift_handovers_total_cod_remitted
        CHECK (total_cod_remitted >= 0),
    CONSTRAINT ck_shift_handovers_failed_parcels_returned
        CHECK (total_failed_parcels_returned >= 0),
    CONSTRAINT ck_shift_handovers_status
        CHECK (status IN ('OPEN', 'CONFIRMED')),
    CONSTRAINT ck_shift_handovers_confirmed_staff
        CHECK (
            (status = 'OPEN' AND received_by_staff_id IS NULL)
                OR (status = 'CONFIRMED' AND received_by_staff_id IS NOT NULL)
            ),
    CONSTRAINT ck_shift_handovers_version
        CHECK (version >= 0)
);

CREATE UNIQUE INDEX uq_shift_handovers_open_shipper
    ON shift_handovers (shipper_id) WHERE status = 'OPEN';

CREATE INDEX idx_shift_handovers_hub_status
    ON shift_handovers (hub_id, status);

CREATE INDEX idx_shift_handovers_shipper_date
    ON shift_handovers (shipper_id, shift_date);


-- 2. Settlement Batches
CREATE TABLE settlement_batches
(
    id                          UUID           NOT NULL DEFAULT gen_random_uuid(),
    code                        VARCHAR(40)    NOT NULL,
    shop_id                     UUID           NOT NULL,
    total_cod_collected         NUMERIC(15, 2) NOT NULL DEFAULT 0,
    total_shipping_fee_deducted NUMERIC(15, 2) NOT NULL DEFAULT 0,
    total_return_fee_deducted   NUMERIC(15, 2) NOT NULL DEFAULT 0,
    previous_debt_deducted      NUMERIC(15, 2) NOT NULL DEFAULT 0,
    net_payout_amount           NUMERIC(15, 2) NOT NULL DEFAULT 0,
    status                      VARCHAR(20)    NOT NULL DEFAULT 'DRAFT',
    created_by                  UUID           NOT NULL,
    version                     BIGINT         NOT NULL DEFAULT 0,
    created_at                  TIMESTAMPTZ(0) NOT NULL DEFAULT now(),
    paid_at                     TIMESTAMPTZ(0),

    CONSTRAINT pk_settlement_batches PRIMARY KEY (id),
    CONSTRAINT uq_settlement_batches_code UNIQUE (code),
    CONSTRAINT fk_settlement_batches_shop_id
        FOREIGN KEY (shop_id) REFERENCES users (id),
    CONSTRAINT fk_settlement_batches_created_by
        FOREIGN KEY (created_by) REFERENCES users (id),

    CONSTRAINT ck_settlement_batches_total_cod_collected
        CHECK (total_cod_collected >= 0),
    CONSTRAINT ck_settlement_batches_total_shipping_fee_deducted
        CHECK (total_shipping_fee_deducted >= 0),
    CONSTRAINT ck_settlement_batches_total_return_fee_deducted
        CHECK (total_return_fee_deducted >= 0),
    CONSTRAINT ck_settlement_batches_previous_debt_deducted
        CHECK (previous_debt_deducted >= 0),
    CONSTRAINT ck_settlement_batches_status
        CHECK (status IN ('DRAFT', 'CONFIRMED', 'PAID')),
    CONSTRAINT ck_settlement_batches_paid_at
        CHECK (
            (status = 'PAID' AND paid_at IS NOT NULL)
                OR (status <> 'PAID' AND paid_at IS NULL)
            ),
    CONSTRAINT ck_settlement_batches_version
        CHECK (version >= 0)
);

CREATE UNIQUE INDEX uq_settlement_batches_active_shop
    ON settlement_batches (shop_id) WHERE status IN ('DRAFT', 'CONFIRMED');

CREATE INDEX idx_settlement_batches_shop_created
    ON settlement_batches (shop_id, created_at);

CREATE INDEX idx_settlement_batches_status
    ON settlement_batches (status);


-- 3. Settlement Batch Items (immutable once parent batch leaves DRAFT; no ON DELETE CASCADE)
CREATE TABLE settlement_batch_items
(
    id                    UUID           NOT NULL DEFAULT gen_random_uuid(),
    settlement_batch_id   UUID           NOT NULL,
    shipment_id           UUID           NOT NULL,
    cod_amount            NUMERIC(15, 2) NOT NULL DEFAULT 0,
    shipping_fee_deducted NUMERIC(15, 2) NOT NULL DEFAULT 0,
    return_fee_deducted   NUMERIC(15, 2) NOT NULL DEFAULT 0,
    created_at            TIMESTAMPTZ(0) NOT NULL DEFAULT now(),

    CONSTRAINT pk_settlement_batch_items PRIMARY KEY (id),
    CONSTRAINT uq_settlement_batch_items_shipment UNIQUE (shipment_id),
    CONSTRAINT fk_settlement_batch_items_batch_id
        FOREIGN KEY (settlement_batch_id) REFERENCES settlement_batches (id),
    CONSTRAINT fk_settlement_batch_items_shipment_id
        FOREIGN KEY (shipment_id) REFERENCES shipments (id),

    CONSTRAINT ck_settlement_batch_items_cod_amount
        CHECK (cod_amount >= 0),
    CONSTRAINT ck_settlement_batch_items_shipping_fee_deducted
        CHECK (shipping_fee_deducted >= 0),
    CONSTRAINT ck_settlement_batch_items_return_fee_deducted
        CHECK (return_fee_deducted >= 0)
);

CREATE INDEX idx_settlement_batch_items_batch_id
    ON settlement_batch_items (settlement_batch_id);

CREATE OR REPLACE FUNCTION trg_settlement_batch_items_guard_mutation()
    RETURNS TRIGGER AS $$
DECLARE
    batch_status VARCHAR(20);
BEGIN
    SELECT status
    INTO batch_status
    FROM settlement_batches
    WHERE id = OLD.settlement_batch_id;

    IF batch_status IS NULL OR batch_status <> 'DRAFT' THEN
        RAISE EXCEPTION 'settlement_batch_items cannot be modified or deleted when batch status is %',
            COALESCE(batch_status, 'UNKNOWN');
    END IF;

    IF TG_OP = 'UPDATE' AND NEW.settlement_batch_id IS DISTINCT FROM OLD.settlement_batch_id THEN
        RAISE EXCEPTION 'settlement_batch_id cannot be changed on settlement_batch_items';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_settlement_batch_items_immutable_after_draft
    BEFORE UPDATE OR DELETE
    ON settlement_batch_items
    FOR EACH ROW EXECUTE FUNCTION trg_settlement_batch_items_guard_mutation();


-- 4. COD Transactions (APPEND-ONLY)
CREATE TABLE cod_transactions
(
    id                     UUID           NOT NULL DEFAULT gen_random_uuid(),
    shipment_id            UUID           NOT NULL,
    shop_id                UUID           NOT NULL,
    shipper_id             UUID,
    tx_type                VARCHAR(30)    NOT NULL,
    amount                 NUMERIC(15, 2) NOT NULL,
    shipping_fee_collected NUMERIC(15, 2) NOT NULL DEFAULT 0,
    direction              VARCHAR(10),
    shift_handover_id      UUID,
    settlement_batch_id    UUID,
    actor_id               UUID,
    reason                 TEXT,
    related_tx_id          UUID,
    created_at             TIMESTAMPTZ(0) NOT NULL DEFAULT now(),

    CONSTRAINT pk_cod_transactions PRIMARY KEY (id),
    CONSTRAINT fk_cod_transactions_shipment_id
        FOREIGN KEY (shipment_id) REFERENCES shipments (id),
    CONSTRAINT fk_cod_transactions_shop_id
        FOREIGN KEY (shop_id) REFERENCES users (id),
    CONSTRAINT fk_cod_transactions_shipper_id
        FOREIGN KEY (shipper_id) REFERENCES users (id),
    CONSTRAINT fk_cod_transactions_shift_handover_id
        FOREIGN KEY (shift_handover_id) REFERENCES shift_handovers (id),
    CONSTRAINT fk_cod_transactions_settlement_batch_id
        FOREIGN KEY (settlement_batch_id) REFERENCES settlement_batches (id),
    CONSTRAINT fk_cod_transactions_actor_id
        FOREIGN KEY (actor_id) REFERENCES users (id),
    CONSTRAINT fk_cod_transactions_related_tx_id
        FOREIGN KEY (related_tx_id) REFERENCES cod_transactions (id),

    CONSTRAINT ck_cod_tx_type
        CHECK (tx_type IN (
                           'COLLECTED_FROM_RECEIVER',
                           'REMITTED_TO_HUB',
                           'SETTLED_TO_SHOP',
                           'ADJUSTMENT',
                           'REVERSAL'
            )),
    CONSTRAINT ck_cod_tx_amount
        CHECK (amount > 0),
    CONSTRAINT ck_cod_tx_shipping_fee_collected
        CHECK (shipping_fee_collected >= 0 AND shipping_fee_collected <= amount),
    CONSTRAINT ck_cod_tx_direction
        CHECK (
            (tx_type IN ('COLLECTED_FROM_RECEIVER', 'REMITTED_TO_HUB', 'SETTLED_TO_SHOP')
                AND direction IS NULL)
                OR (tx_type IN ('ADJUSTMENT', 'REVERSAL')
                AND direction IS NOT NULL
                AND direction IN ('INCREASE', 'DECREASE'))
            ),
    CONSTRAINT ck_cod_tx_refs_by_type
        CHECK (
            (tx_type = 'COLLECTED_FROM_RECEIVER'
                AND shipper_id IS NOT NULL
                AND shift_handover_id IS NULL
                AND settlement_batch_id IS NULL
                AND related_tx_id IS NULL)
                OR (tx_type = 'REMITTED_TO_HUB'
                AND shipper_id IS NOT NULL
                AND shift_handover_id IS NOT NULL
                AND settlement_batch_id IS NULL
                AND related_tx_id IS NULL)
                OR (tx_type = 'SETTLED_TO_SHOP'
                AND shift_handover_id IS NULL
                AND settlement_batch_id IS NOT NULL
                AND shipping_fee_collected = 0
                AND related_tx_id IS NULL)
                OR (tx_type IN ('ADJUSTMENT', 'REVERSAL')
                AND actor_id IS NOT NULL
                AND NULLIF(BTRIM(reason), '') IS NOT NULL
                AND related_tx_id IS NOT NULL)
            )
);

CREATE UNIQUE INDEX uq_cod_tx_core_once
    ON cod_transactions (shipment_id, tx_type)
    WHERE tx_type IN ('COLLECTED_FROM_RECEIVER', 'REMITTED_TO_HUB', 'SETTLED_TO_SHOP');

CREATE INDEX idx_cod_transactions_shipper_type
    ON cod_transactions (shipper_id, tx_type);

CREATE INDEX idx_cod_transactions_shop_created
    ON cod_transactions (shop_id, created_at);

CREATE INDEX idx_cod_transactions_shipment_id
    ON cod_transactions (shipment_id);

CREATE INDEX idx_cod_transactions_shift_handover_id
    ON cod_transactions (shift_handover_id);

CREATE INDEX idx_cod_transactions_settlement_batch_id
    ON cod_transactions (settlement_batch_id);

CREATE OR REPLACE FUNCTION trg_cod_transactions_prevent_mutation()
    RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'cod_transactions is append-only: updates and deletes are prohibited';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cod_transactions_append_only
    BEFORE UPDATE OR DELETE
    ON cod_transactions
    FOR EACH ROW EXECUTE FUNCTION trg_cod_transactions_prevent_mutation();
