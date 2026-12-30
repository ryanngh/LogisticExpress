-- Enforce Hub-and-Spoke rule: only LOCAL_POST_OFFICE hubs can be assigned wards directly.

-- 1. Unassign any wards currently linked to non-LOCAL_POST_OFFICE hubs (e.g. REGIONAL_HUB).
UPDATE wards w
SET assigned_hub_id = NULL
FROM hubs h
WHERE w.assigned_hub_id = h.id
  AND h.level <> 'LOCAL_POST_OFFICE';

-- 2. Prevent assigning a ward to a non-LOCAL_POST_OFFICE hub on INSERT/UPDATE.
CREATE OR REPLACE FUNCTION fn_enforce_ward_local_hub_only()
RETURNS TRIGGER AS $$
DECLARE
    v_hub_level VARCHAR(30);
BEGIN
    IF NEW.assigned_hub_id IS NOT NULL THEN
        SELECT level INTO v_hub_level
        FROM hubs
        WHERE id = NEW.assigned_hub_id;

        IF v_hub_level IS DISTINCT FROM 'LOCAL_POST_OFFICE' THEN
            RAISE EXCEPTION 'Only LOCAL_POST_OFFICE hubs can be assigned wards (hub_id=%, level=%)',
                NEW.assigned_hub_id, COALESCE(v_hub_level, 'NOT_FOUND');
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_wards_enforce_local_hub_only ON wards;
CREATE TRIGGER trg_wards_enforce_local_hub_only
    BEFORE INSERT OR UPDATE OF assigned_hub_id ON wards
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_ward_local_hub_only();

-- 3. Prevent changing a LOCAL_POST_OFFICE hub to another level while wards are still assigned to it.
CREATE OR REPLACE FUNCTION fn_enforce_hub_level_no_assigned_wards()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.level <> 'LOCAL_POST_OFFICE' AND OLD.level = 'LOCAL_POST_OFFICE' THEN
        IF EXISTS (SELECT 1 FROM wards WHERE assigned_hub_id = NEW.id) THEN
            RAISE EXCEPTION 'Cannot change hub % level to % while wards are still assigned',
                NEW.code, NEW.level;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_hubs_enforce_level_no_assigned_wards ON hubs;
CREATE TRIGGER trg_hubs_enforce_level_no_assigned_wards
    BEFORE UPDATE OF level ON hubs
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_hub_level_no_assigned_wards();
