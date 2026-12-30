-- Soft-hide leaked test artifact provinces ('Prov') while preserving FK integrity and immutable history.
ALTER TABLE provinces
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

UPDATE provinces
SET is_active = FALSE
WHERE name = 'Prov'
  AND code ~ '^P[0-9A-F]{4}$';

-- Allow non-shipper staff_profiles (DISPATCHER, ACCOUNTANT, ADMIN) to store NULL vehicle specs.
-- Existing CHECK constraints (max_capacity_gram > 0, max_orders_per_shift > 0) permit NULL in PostgreSQL.
ALTER TABLE staff_profiles
    ALTER COLUMN max_capacity_gram DROP NOT NULL,
    ALTER COLUMN max_capacity_gram DROP DEFAULT,
    ALTER COLUMN max_orders_per_shift DROP NOT NULL,
    ALTER COLUMN max_orders_per_shift DROP DEFAULT;
