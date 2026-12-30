-- V7__create_privacy_audit_schema.sql

-- 1. Data Access Audit Logs
CREATE TABLE data_access_audit_logs
(
    id             UUID         NOT NULL DEFAULT gen_random_uuid(),
    actor_user_id  UUID         NOT NULL,
    shipment_id    UUID         NOT NULL,
    field_accessed VARCHAR(30)  NOT NULL,
    purpose        VARCHAR(150) NOT NULL,
    ip_address     VARCHAR(45),
    accessed_at    TIMESTAMPTZ(0) NOT NULL DEFAULT now(),

    CONSTRAINT pk_data_access_audit_logs PRIMARY KEY (id),
    CONSTRAINT fk_data_access_audit_logs_actor_user_id
        FOREIGN KEY (actor_user_id) REFERENCES users (id),
    CONSTRAINT fk_data_access_audit_logs_shipment_id
        FOREIGN KEY (shipment_id) REFERENCES shipments (id),

    CONSTRAINT ck_data_access_audit_logs_field_accessed
        CHECK (field_accessed IN ('SENDER_PHONE', 'SENDER_ADDRESS', 'RECEIVER_PHONE', 'RECEIVER_ADDRESS'))
);

CREATE INDEX idx_data_access_audit_logs_actor_accessed
    ON data_access_audit_logs (actor_user_id, accessed_at);

CREATE INDEX idx_data_access_audit_logs_shipment_accessed
    ON data_access_audit_logs (shipment_id, accessed_at);


-- 2. Outbox Events
CREATE TABLE outbox_events
(
    id             UUID         NOT NULL DEFAULT gen_random_uuid(),
    aggregate_type VARCHAR(50)  NOT NULL,
    aggregate_id   UUID         NOT NULL,
    event_type     VARCHAR(80)  NOT NULL,
    payload        TEXT         NOT NULL,
    status         VARCHAR(20)  NOT NULL DEFAULT 'PENDING',
    retry_count    INTEGER      NOT NULL DEFAULT 0,
    next_retry_at  TIMESTAMPTZ(0),
    last_error     TEXT,
    locked_at      TIMESTAMPTZ(0),
    created_at     TIMESTAMPTZ(0) NOT NULL DEFAULT now(),
    published_at   TIMESTAMPTZ(0),

    CONSTRAINT pk_outbox_events PRIMARY KEY (id),

    CONSTRAINT ck_outbox_events_status
        CHECK (status IN ('PENDING', 'PUBLISHED', 'FAILED')),
    CONSTRAINT ck_outbox_events_retry_count
        CHECK (retry_count >= 0)
);

CREATE INDEX idx_outbox_events_pending_retry
    ON outbox_events (status, next_retry_at)
    WHERE status IN ('PENDING', 'FAILED');

CREATE INDEX idx_outbox_events_aggregate
    ON outbox_events (aggregate_type, aggregate_id, created_at);
