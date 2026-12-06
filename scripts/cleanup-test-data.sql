-- scripts/cleanup-test-data.sql
-- Idempotent cleanup of Integration Test (@it.local) & QA Test (qa_*@test.local) artifacts.
-- Preserves 100% of master data (34 provinces, 3,321 wards, 10,599 mappings, 7 real hubs,
-- service_types, rate_cards), ryan.huuhuynh@gmail.com, and the 15 baseline demo shipments (LX261129*).

BEGIN;

-- Temporarily disable append-only/immutability triggers strictly inside this transaction
ALTER TABLE tracking_events DISABLE TRIGGER trg_tracking_events_append_only;
ALTER TABLE cod_transactions DISABLE TRIGGER trg_cod_transactions_append_only;
ALTER TABLE settlement_batch_items DISABLE TRIGGER trg_settlement_batch_items_immutable_after_draft;

DO $$
DECLARE
    v_test_user_ids UUID[];
    v_test_hub_ids UUID[];
    v_test_shipment_ids UUID[];
    v_test_manifest_ids UUID[];
    v_test_trip_ids UUID[];
    v_test_batch_ids UUID[];
    v_test_route_ids UUID[];
    v_test_settlement_ids UUID[];
    v_test_handover_ids UUID[];
    v_cnt INTEGER;
BEGIN
    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_test_user_ids
    FROM users
    WHERE email LIKE '%@it.local' OR email LIKE '%@test.local';

    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_test_hub_ids
    FROM hubs
    WHERE code LIKE 'DEST-%' OR code LIKE 'ORIG-%';

    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_test_shipment_ids
    FROM shipments
    WHERE tracking_code LIKE 'LEIT%'
       OR tracking_code LIKE 'LE261205%'
       OR shop_id = ANY(v_test_user_ids)
       OR origin_hub_id = ANY(v_test_hub_ids)
       OR dest_hub_id = ANY(v_test_hub_ids);

    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_test_settlement_ids
    FROM settlement_batches
    WHERE shop_id = ANY(v_test_user_ids)
       OR created_by = ANY(v_test_user_ids);

    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_test_handover_ids
    FROM shift_handovers
    WHERE shipper_id = ANY(v_test_user_ids)
       OR received_by_staff_id = ANY(v_test_user_ids)
       OR hub_id = ANY(v_test_hub_ids);

    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_test_batch_ids
    FROM optimization_batches
    WHERE created_by = ANY(v_test_user_ids)
       OR hub_id = ANY(v_test_hub_ids)
       OR id IN (
           SELECT DISTINCT dr.optimization_batch_id
           FROM dispatch_routes dr
           JOIN delivery_stops ds ON ds.route_id = dr.id
           WHERE dr.optimization_batch_id IS NOT NULL
             AND ds.shipment_id = ANY(v_test_shipment_ids)
       );

    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_test_route_ids
    FROM dispatch_routes
    WHERE shipper_id = ANY(v_test_user_ids)
       OR hub_id = ANY(v_test_hub_ids)
       OR optimization_batch_id = ANY(v_test_batch_ids)
       OR id IN (
           SELECT DISTINCT ds.route_id
           FROM delivery_stops ds
           WHERE ds.shipment_id = ANY(v_test_shipment_ids)
       );

    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_test_manifest_ids
    FROM manifests
    WHERE created_by = ANY(v_test_user_ids)
       OR received_by = ANY(v_test_user_ids)
       OR origin_hub_id = ANY(v_test_hub_ids)
       OR dest_hub_id = ANY(v_test_hub_ids);

    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_test_trip_ids
    FROM trips
    WHERE origin_hub_id = ANY(v_test_hub_ids)
       OR dest_hub_id = ANY(v_test_hub_ids)
       OR (code LIKE 'TR261205%' AND NOT EXISTS (
           SELECT 1 FROM manifests m WHERE m.trip_id = trips.id AND NOT (m.id = ANY(v_test_manifest_ids))
       ));

    RAISE NOTICE 'Identified test targets -> users: %, hubs: %, shipments: %, routes: %, batches: %',
        cardinality(v_test_user_ids), cardinality(v_test_hub_ids),
        cardinality(v_test_shipment_ids), cardinality(v_test_route_ids), cardinality(v_test_batch_ids);

    -- 1. Audit logs & Outbox events for test shipments/users
    DELETE FROM data_access_audit_logs
    WHERE actor_user_id = ANY(v_test_user_ids) OR shipment_id = ANY(v_test_shipment_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted data_access_audit_logs: %', v_cnt;

    DELETE FROM outbox_events
    WHERE aggregate_type = 'SHIPMENT' AND aggregate_id = ANY(v_test_shipment_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted outbox_events: %', v_cnt;

    -- 2. COD & Settlement records tied to test shipments/users/batches/handovers
    DELETE FROM cod_transactions
    WHERE related_tx_id IS NOT NULL
      AND (shipment_id = ANY(v_test_shipment_ids)
           OR shop_id = ANY(v_test_user_ids)
           OR shipper_id = ANY(v_test_user_ids)
           OR settlement_batch_id = ANY(v_test_settlement_ids)
           OR shift_handover_id = ANY(v_test_handover_ids));

    DELETE FROM cod_transactions
    WHERE shipment_id = ANY(v_test_shipment_ids)
       OR shop_id = ANY(v_test_user_ids)
       OR shipper_id = ANY(v_test_user_ids)
       OR settlement_batch_id = ANY(v_test_settlement_ids)
       OR shift_handover_id = ANY(v_test_handover_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted cod_transactions: %', v_cnt;

    DELETE FROM settlement_batch_items
    WHERE settlement_batch_id = ANY(v_test_settlement_ids)
       OR shipment_id = ANY(v_test_shipment_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted settlement_batch_items: %', v_cnt;

    DELETE FROM settlement_batches WHERE id = ANY(v_test_settlement_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted settlement_batches: %', v_cnt;

    DELETE FROM shift_handovers WHERE id = ANY(v_test_handover_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted shift_handovers: %', v_cnt;

    -- 3. Dispatch stops, routes, optimization batches
    DELETE FROM delivery_stops
    WHERE route_id = ANY(v_test_route_ids) OR shipment_id = ANY(v_test_shipment_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted delivery_stops: %', v_cnt;

    DELETE FROM dispatch_routes WHERE id = ANY(v_test_route_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted dispatch_routes: %', v_cnt;

    DELETE FROM optimization_batches WHERE id = ANY(v_test_batch_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted optimization_batches: %', v_cnt;

    -- 4. Linehaul manifests & trips
    DELETE FROM manifest_items
    WHERE manifest_id = ANY(v_test_manifest_ids) OR shipment_id = ANY(v_test_shipment_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted manifest_items: %', v_cnt;

    DELETE FROM manifests WHERE id = ANY(v_test_manifest_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted manifests: %', v_cnt;

    DELETE FROM trips WHERE id = ANY(v_test_trip_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted trips: %', v_cnt;

    -- 5. Tracking events & Shipments
    DELETE FROM tracking_events
    WHERE shipment_id = ANY(v_test_shipment_ids) OR actor_id = ANY(v_test_user_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted tracking_events: %', v_cnt;

    DELETE FROM shipments WHERE id = ANY(v_test_shipment_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted shipments: %', v_cnt;

    -- 6. Orphaned duplicate/test addresses BEFORE users (fk_addresses_verified_by)
    DELETE FROM addresses a
    WHERE a.id::text NOT LIKE '40000000-%'
      AND NOT EXISTS (SELECT 1 FROM shipments s WHERE s.pickup_address_id = a.id OR s.delivery_address_id = a.id)
      AND NOT EXISTS (SELECT 1 FROM hubs h WHERE h.address_id = a.id)
      AND NOT EXISTS (SELECT 1 FROM shop_profiles sp WHERE sp.pickup_address_id = a.id);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted orphaned test/duplicate addresses: %', v_cnt;

    UPDATE addresses SET verified_by = NULL WHERE verified_by = ANY(v_test_user_ids);

    -- 7. Users & profiles
    DELETE FROM user_sessions WHERE user_id = ANY(v_test_user_ids);
    DELETE FROM verification_tokens WHERE user_id = ANY(v_test_user_ids);
    DELETE FROM staff_profiles WHERE user_id = ANY(v_test_user_ids) OR hub_id = ANY(v_test_hub_ids);
    DELETE FROM shop_profiles WHERE user_id = ANY(v_test_user_ids);
    DELETE FROM user_profile WHERE user_id = ANY(v_test_user_ids);
    DELETE FROM user_credentials WHERE user_id = ANY(v_test_user_ids);
    DELETE FROM user_app_roles WHERE user_id = ANY(v_test_user_ids);
    DELETE FROM users WHERE id = ANY(v_test_user_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted users: %', v_cnt;

    -- 8. Test hubs, fake wards, fake provinces
    UPDATE wards SET assigned_hub_id = NULL WHERE assigned_hub_id = ANY(v_test_hub_ids);
    DELETE FROM hubs WHERE id = ANY(v_test_hub_ids);
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted test hubs: %', v_cnt;

    DELETE FROM wards WHERE code IN ('W35C1', 'W41C4', 'WBB56', 'WC3B6');
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted fake wards: %', v_cnt;

    DELETE FROM provinces WHERE code IN ('P35C1', 'P41C4', 'PBB56', 'PC3B6');
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    RAISE NOTICE 'Deleted fake provinces: %', v_cnt;
END $$;

ALTER TABLE tracking_events ENABLE TRIGGER trg_tracking_events_append_only;
ALTER TABLE cod_transactions ENABLE TRIGGER trg_cod_transactions_append_only;
ALTER TABLE settlement_batch_items ENABLE TRIGGER trg_settlement_batch_items_immutable_after_draft;

COMMIT;
