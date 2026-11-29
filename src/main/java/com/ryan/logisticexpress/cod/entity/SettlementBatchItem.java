package com.ryan.logisticexpress.cod.entity;

import com.ryan.logisticexpress.shipment.entity.Shipment;
import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(
        name = "settlement_batch_items",
        uniqueConstraints = {
                @UniqueConstraint(name = "uq_settlement_batch_items_shipment", columnNames = "shipment_id")
        }
)
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor(access = AccessLevel.PRIVATE)
@Builder
@EqualsAndHashCode(onlyExplicitlyIncluded = true)
public class SettlementBatchItem {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    @EqualsAndHashCode.Include
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "settlement_batch_id", nullable = false, updatable = false)
    private SettlementBatch settlementBatch;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "shipment_id", nullable = false, unique = true, updatable = false)
    private Shipment shipment;

    @Builder.Default
    @Column(name = "cod_amount", nullable = false, precision = 15, scale = 2, updatable = false)
    private BigDecimal codAmount = BigDecimal.ZERO;

    @Builder.Default
    @Column(name = "shipping_fee_deducted", nullable = false, precision = 15, scale = 2, updatable = false)
    private BigDecimal shippingFeeDeducted = BigDecimal.ZERO;

    @Builder.Default
    @Column(name = "return_fee_deducted", nullable = false, precision = 15, scale = 2, updatable = false)
    private BigDecimal returnFeeDeducted = BigDecimal.ZERO;

    @Builder.Default
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @PrePersist
    protected void onCreate() {
        if (this.createdAt == null) {
            this.createdAt = Instant.now();
        }
        if (this.codAmount == null) {
            this.codAmount = BigDecimal.ZERO;
        }
        if (this.shippingFeeDeducted == null) {
            this.shippingFeeDeducted = BigDecimal.ZERO;
        }
        if (this.returnFeeDeducted == null) {
            this.returnFeeDeducted = BigDecimal.ZERO;
        }
    }
}
