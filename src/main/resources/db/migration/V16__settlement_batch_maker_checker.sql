-- BUG-015: Enforce 100% Maker-Checker on settlement batches (no backfill for legacy rows)

ALTER TABLE settlement_batches
    ADD COLUMN confirmed_by UUID,
    ADD COLUMN confirmed_at TIMESTAMPTZ(0),
    ADD COLUMN paid_by UUID;

ALTER TABLE settlement_batches
    ADD CONSTRAINT fk_settlement_batches_confirmed_by
        FOREIGN KEY (confirmed_by) REFERENCES users (id),
    ADD CONSTRAINT fk_settlement_batches_paid_by
        FOREIGN KEY (paid_by) REFERENCES users (id),
    ADD CONSTRAINT ck_settlement_batches_confirmed_ne_created
        CHECK (confirmed_by IS NULL OR confirmed_by <> created_by),
    ADD CONSTRAINT ck_settlement_batches_paid_ne_created
        CHECK (paid_by IS NULL OR paid_by <> created_by);
