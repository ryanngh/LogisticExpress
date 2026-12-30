ALTER TABLE optimization_batches
    ADD COLUMN shift_start_time VARCHAR(8) NOT NULL DEFAULT '08:00',
    ADD COLUMN unassigned_shipments_json TEXT;
