-- BUG-003: Unify delivery time windows to minutes from midnight (0..1439, start < end)
-- Uses tracking_events.reason_code = 'DELIVERY_RESCHEDULED'.

UPDATE shipments s
SET delivery_time_window_start = delivery_time_window_start + 480,
    delivery_time_window_end   = delivery_time_window_end + 480
WHERE delivery_time_window_start IS NOT NULL
  AND delivery_time_window_end IS NOT NULL
  AND delivery_time_window_start >= 0
  AND delivery_time_window_end <= 600
  AND EXISTS (
      SELECT 1
      FROM tracking_events te
      WHERE te.shipment_id = s.id
        AND te.reason_code = 'DELIVERY_RESCHEDULED'
  );

UPDATE delivery_stops ds
SET time_window_start_min = time_window_start_min + 480,
    time_window_end_min   = time_window_end_min + 480
WHERE time_window_start_min IS NOT NULL
  AND time_window_end_min IS NOT NULL
  AND time_window_start_min >= 0
  AND time_window_end_min <= 600
  AND (
      EXISTS (
          SELECT 1
          FROM tracking_events te
          WHERE te.shipment_id = ds.shipment_id
            AND te.reason_code = 'DELIVERY_RESCHEDULED'
      )
      OR EXISTS (
          SELECT 1
          FROM dispatch_routes dr
          WHERE dr.id = ds.route_id
            AND dr.optimization_batch_id IS NOT NULL
      )
  );

ALTER TABLE shipments
    ADD CONSTRAINT ck_shipments_delivery_tw_range
    CHECK (
        (delivery_time_window_start IS NULL AND delivery_time_window_end IS NULL)
        OR (
            delivery_time_window_start IS NOT NULL
            AND delivery_time_window_end IS NOT NULL
            AND delivery_time_window_start >= 0
            AND delivery_time_window_end <= 1439
            AND delivery_time_window_start < delivery_time_window_end
        )
    );

ALTER TABLE delivery_stops
    ADD CONSTRAINT ck_delivery_stops_tw_range
    CHECK (
        (time_window_start_min IS NULL AND time_window_end_min IS NULL)
        OR (
            time_window_start_min IS NOT NULL
            AND time_window_end_min IS NOT NULL
            AND time_window_start_min >= 0
            AND time_window_end_min <= 1439
            AND time_window_start_min < time_window_end_min
        )
    );
