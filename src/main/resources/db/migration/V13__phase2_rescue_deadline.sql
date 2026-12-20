-- Phase 2 A5: Track ON_HOLD_FOR_RETURN rescue window timestamps at backend/DB level
ALTER TABLE shipments
    ADD COLUMN IF NOT EXISTS on_hold_at TIMESTAMPTZ(0),
    ADD COLUMN IF NOT EXISTS rescue_deadline TIMESTAMPTZ(0);

-- Backfill existing ON_HOLD_FOR_RETURN shipments from latest ON_HOLD_FOR_RETURN tracking event
UPDATE shipments s
SET on_hold_at = sub.hold_at,
    rescue_deadline = sub.hold_at + INTERVAL '24 hours'
FROM (
    SELECT te.shipment_id, MAX(te.occurred_at) AS hold_at
    FROM tracking_events te
    WHERE te.status = 'ON_HOLD_FOR_RETURN'
    GROUP BY te.shipment_id
) sub
WHERE s.id = sub.shipment_id
  AND s.current_status = 'ON_HOLD_FOR_RETURN'
  AND s.on_hold_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_shipments_on_hold_deadline
    ON shipments (rescue_deadline)
    WHERE current_status = 'ON_HOLD_FOR_RETURN' AND rescue_deadline IS NOT NULL;
