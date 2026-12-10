package com.ryan.logisticexpress.cod.entity;

import com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus;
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

    @Version
    @Column(name = "version", nullable = false)
    @Builder.Default
    private Long version = 0L;

    @Builder.Default
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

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
