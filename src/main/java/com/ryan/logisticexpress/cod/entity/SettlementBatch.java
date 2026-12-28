package com.ryan.logisticexpress.cod.entity;

import com.ryan.logisticexpress.cod.enums.SettlementStatus;
import com.ryan.logisticexpress.user.entity.User;
import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(
        name = "settlement_batches",
        uniqueConstraints = {
                @UniqueConstraint(name = "uq_settlement_batches_code", columnNames = "code")
        }
)
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor(access = AccessLevel.PRIVATE)
@Builder
@EqualsAndHashCode(onlyExplicitlyIncluded = true)
public class SettlementBatch {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    @EqualsAndHashCode.Include
    private UUID id;

    @Column(name = "code", nullable = false, unique = true, length = 40, updatable = false)
    private String code;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "shop_id", nullable = false, updatable = false)
    private User shop;

    @Builder.Default
    @Column(name = "total_cod_collected", nullable = false, precision = 15, scale = 2, updatable = false)
    private BigDecimal totalCodCollected = BigDecimal.ZERO;

    @Builder.Default
    @Column(name = "total_shipping_fee_deducted", nullable = false, precision = 15, scale = 2, updatable = false)
    private BigDecimal totalShippingFeeDeducted = BigDecimal.ZERO;

    @Builder.Default
    @Column(name = "total_return_fee_deducted", nullable = false, precision = 15, scale = 2, updatable = false)
    private BigDecimal totalReturnFeeDeducted = BigDecimal.ZERO;

    @Builder.Default
    @Column(name = "previous_debt_deducted", nullable = false, precision = 15, scale = 2, updatable = false)
    private BigDecimal previousDebtDeducted = BigDecimal.ZERO;

    @Builder.Default
    @Column(name = "net_payout_amount", nullable = false, precision = 15, scale = 2, updatable = false)
    private BigDecimal netPayoutAmount = BigDecimal.ZERO;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 20)
    @Builder.Default
    private SettlementStatus status = SettlementStatus.DRAFT;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "created_by", nullable = false, updatable = false)
    private User createdBy;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "confirmed_by")
    private User confirmedBy;

    @Column(name = "confirmed_at")
    private Instant confirmedAt;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "paid_by")
    private User paidBy;

    @Version
    @Column(name = "version", nullable = false)
    @Builder.Default
    private Long version = 0L;

    @Builder.Default
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "paid_at")
    private Instant paidAt;

    @Column(name = "payment_reference", length = 100)
    private String paymentReference;

    public void confirm(User checker, Instant confirmedAt) {
        this.status = SettlementStatus.CONFIRMED;
        this.confirmedBy = checker;
        this.confirmedAt = confirmedAt;
    }

    public void markPaid(User payer, Instant paidAt) {
        markPaid(payer, paidAt, null);
    }

    public void markPaid(User payer, Instant paidAt, String paymentReference) {
        this.status = SettlementStatus.PAID;
        this.paidBy = payer;
        this.paidAt = paidAt;
        this.paymentReference = paymentReference;
    }

    @PrePersist
    protected void onCreate() {
        if (this.createdAt == null) {
            this.createdAt = Instant.now();
        }
        if (this.status == null) {
            this.status = SettlementStatus.DRAFT;
        }
        if (this.version == null) {
            this.version = 0L;
        }
    }
}
