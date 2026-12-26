package com.ryan.logisticexpress.cod.entity;

import com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus;
import com.ryan.logisticexpress.cod.enums.ShortageRecoveryStatus;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.user.entity.User;
import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

@Entity
@Table(name = "shift_handovers")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor(access = AccessLevel.PRIVATE)
@Builder
@EqualsAndHashCode(onlyExplicitlyIncluded = true)
public class ShiftHandover {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    @EqualsAndHashCode.Include
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "shipper_id", nullable = false, updatable = false)
    private User shipper;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "hub_id", nullable = false, updatable = false)
    private Hub hub;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "received_by_staff_id")
    private User receivedByStaff;

    @Column(name = "shift_date", nullable = false, updatable = false)
    private LocalDate shiftDate;

    @Builder.Default
    @Column(name = "total_cod_expected", nullable = false, precision = 15, scale = 2, updatable = false)
    private BigDecimal totalCodExpected = BigDecimal.ZERO;

    @Builder.Default
    @Column(name = "total_cod_remitted", nullable = false, precision = 15, scale = 2)
    private BigDecimal totalCodRemitted = BigDecimal.ZERO;

    @Builder.Default
    @Column(name = "total_failed_parcels_returned", nullable = false)
    private Integer totalFailedParcelsReturned = 0;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 20)
    @Builder.Default
    private ShiftHandoverStatus status = ShiftHandoverStatus.OPEN;

    @Column(name = "confirmed_at")
    private Instant confirmedAt;

    @Column(name = "discrepancy_reason", columnDefinition = "TEXT")
    private String discrepancyReason;

    @Builder.Default
    @Column(name = "recovered_amount", nullable = false, precision = 15, scale = 2)
    private BigDecimal recoveredAmount = BigDecimal.ZERO;

    @Enumerated(EnumType.STRING)
    @Column(name = "recovery_status", nullable = false, length = 30)
    @Builder.Default
    private ShortageRecoveryStatus recoveryStatus = ShortageRecoveryStatus.NONE;

    @Version
    @Column(name = "version", nullable = false)
    @Builder.Default
    private Long version = 0L;

    @Builder.Default
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    public BigDecimal getInitialShortageAmount() {
        if (this.status != ShiftHandoverStatus.DISCREPANCY) {
            return BigDecimal.ZERO;
        }
        BigDecimal expected = this.totalCodExpected != null ? this.totalCodExpected : BigDecimal.ZERO;
        BigDecimal remitted = this.totalCodRemitted != null ? this.totalCodRemitted : BigDecimal.ZERO;
        BigDecimal diff = expected.subtract(remitted);
        return diff.compareTo(BigDecimal.ZERO) > 0 ? diff : BigDecimal.ZERO;
    }

    public BigDecimal getRemainingShortageAmount() {
        BigDecimal initial = getInitialShortageAmount();
        BigDecimal recovered = this.recoveredAmount != null ? this.recoveredAmount : BigDecimal.ZERO;
        BigDecimal remaining = initial.subtract(recovered);
        return remaining.compareTo(BigDecimal.ZERO) > 0 ? remaining : BigDecimal.ZERO;
    }

    public void applyRecovery(BigDecimal amount) {
        BigDecimal current = this.recoveredAmount != null ? this.recoveredAmount : BigDecimal.ZERO;
        this.recoveredAmount = current.add(amount);
        this.recoveryStatus = getRemainingShortageAmount().compareTo(BigDecimal.ZERO) == 0
                ? ShortageRecoveryStatus.RECOVERED
                : ShortageRecoveryStatus.PENDING_RECOVERY;
    }

    @PrePersist
    protected void onCreate() {
        if (this.createdAt == null) {
            this.createdAt = Instant.now();
        }
        if (this.totalCodExpected == null) {
            this.totalCodExpected = BigDecimal.ZERO;
        }
        if (this.totalCodRemitted == null) {
            this.totalCodRemitted = BigDecimal.ZERO;
        }
        if (this.recoveredAmount == null) {
            this.recoveredAmount = BigDecimal.ZERO;
        }
        if (this.recoveryStatus == null) {
            this.recoveryStatus = ShortageRecoveryStatus.NONE;
        }
        if (this.totalFailedParcelsReturned == null) {
            this.totalFailedParcelsReturned = 0;
        }
        if (this.status == null) {
            this.status = ShiftHandoverStatus.OPEN;
        }
        if (this.version == null) {
            this.version = 0L;
        }
    }
}
