package com.ryan.logisticexpress.cod.entity;

import com.ryan.logisticexpress.cod.enums.CodTxDirection;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.user.entity.User;
import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "cod_transactions")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor(access = AccessLevel.PRIVATE)
@Builder
@EqualsAndHashCode(onlyExplicitlyIncluded = true)
public class CodTransaction {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    @EqualsAndHashCode.Include
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "shipment_id", nullable = false, updatable = false)
    private Shipment shipment;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "shop_id", nullable = false, updatable = false)
    private User shop;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "shipper_id", updatable = false)
    private User shipper;

    @Enumerated(EnumType.STRING)
    @Column(name = "tx_type", nullable = false, length = 30, updatable = false)
    private CodTxType txType;

    @Column(name = "amount", nullable = false, precision = 15, scale = 2, updatable = false)
    private BigDecimal amount;

    @Builder.Default
    @Column(name = "shipping_fee_collected", nullable = false, precision = 15, scale = 2, updatable = false)
    private BigDecimal shippingFeeCollected = BigDecimal.ZERO;

    @Enumerated(EnumType.STRING)
    @Column(name = "direction", length = 10, updatable = false)
    private CodTxDirection direction;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "shift_handover_id", updatable = false)
    private ShiftHandover shiftHandover;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "settlement_batch_id", updatable = false)
    private SettlementBatch settlementBatch;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "actor_id", updatable = false)
    private User actor;

    @Column(name = "reason", columnDefinition = "TEXT", updatable = false)
    private String reason;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "related_tx_id", updatable = false)
    private CodTransaction relatedTx;

    @Builder.Default
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    public BigDecimal getGoodsCodAmount() {
        BigDecimal amt = this.amount != null ? this.amount : BigDecimal.ZERO;
        BigDecimal fee = this.shippingFeeCollected != null ? this.shippingFeeCollected : BigDecimal.ZERO;
        return amt.subtract(fee);
    }

    @PrePersist
    protected void onCreate() {
        if (this.createdAt == null) {
            this.createdAt = Instant.now();
        }
        if (this.shippingFeeCollected == null) {
            this.shippingFeeCollected = BigDecimal.ZERO;
        }
    }
}
