package com.ryan.logisticexpress.privacy.entity;

import com.ryan.logisticexpress.privacy.enums.SensitiveFieldType;
import jakarta.persistence.*;
import lombok.*;

import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "data_access_audit_logs")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor(access = AccessLevel.PRIVATE)
@Builder
@EqualsAndHashCode(onlyExplicitlyIncluded = true)
public class DataAccessAuditLog {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    @EqualsAndHashCode.Include
    private UUID id;

    @Column(name = "actor_user_id", nullable = false, updatable = false)
    private UUID actorUserId;

    @Column(name = "shipment_id", nullable = false, updatable = false)
    private UUID shipmentId;

    @Enumerated(EnumType.STRING)
    @Column(name = "field_accessed", nullable = false, updatable = false, length = 30)
    private SensitiveFieldType fieldAccessed;

    @Column(name = "purpose", nullable = false, updatable = false, length = 150)
    private String purpose;

    @Column(name = "ip_address", updatable = false, length = 45)
    private String ipAddress;

    @Column(name = "accessed_at", nullable = false, updatable = false)
    private Instant accessedAt;

    @PrePersist
    protected void onCreate() {
        if (this.accessedAt == null) {
            this.accessedAt = Instant.now();
        }
    }
}
