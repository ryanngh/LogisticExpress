-- BUG-014: Ensure delivered_at is never earlier than created_at
UPDATE shipments
SET delivered_at = created_at
WHERE delivered_at IS NOT NULL
  AND delivered_at < created_at;

ALTER TABLE shipments
    ADD CONSTRAINT ck_shipments_delivered_after_created
    CHECK (delivered_at IS NULL OR delivered_at >= created_at);
