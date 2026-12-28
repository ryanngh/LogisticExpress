package com.ryan.logisticexpress.cod.entity;

import com.ryan.logisticexpress.shipment.entity.Shipment;
import jakarta.persistence.*;
import lombok.*;

import java.time.Instant;
import java.util.UUID;

@Entity
@Table(
        name = "shift_handover_items",
        uniqueConstraints = {
                @UniqueConstraint(name = "uq_shift_handover_items_shipment", columnNames = "shipment_id"),
                @UniqueConstraint(name = "uq_shift_handover_items_collected_tx", columnNames = "collected_tx_id")
        }
)
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor(access = AccessLevel.PRIVATE)
@Builder
@EqualsAndHashCode(onlyExplicitlyIncluded = true)
public class ShiftHandoverItem {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    @EqualsAndHashCode.Include
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "shift_handover_id", nullable = false, updatable = false)
    private ShiftHandover shiftHandover;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "shipment_id", nullable = false, updatable = false)
    private Shipment shipment;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "collected_tx_id", nullable = false, updatable = false)
    private CodTransaction collectedTx;

    @Builder.Default
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @PrePersist
    protected void onCreate() {
        if (this.createdAt == null) {
            this.createdAt = Instant.now();
        }
    }
}
