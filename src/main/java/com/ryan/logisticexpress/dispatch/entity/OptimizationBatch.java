package com.ryan.logisticexpress.dispatch.entity;

import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.user.entity.User;
import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

@Entity
@Table(name = "optimization_batches")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor(access = AccessLevel.PRIVATE)
@Builder
@EqualsAndHashCode(onlyExplicitlyIncluded = true)
public class OptimizationBatch {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    @EqualsAndHashCode.Include
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "hub_id", nullable = false, updatable = false)
    private Hub hub;

    @Column(name = "route_date", nullable = false, updatable = false)
    private LocalDate routeDate;

    @Column(name = "solver_status", nullable = false, length = 30)
    private String solverStatus;

    @Builder.Default
    @Column(name = "baseline_distance_km", nullable = false, precision = 10, scale = 2)
    private BigDecimal baselineDistanceKm = BigDecimal.ZERO;

    @Builder.Default
    @Column(name = "optimized_distance_km", nullable = false, precision = 10, scale = 2)
    private BigDecimal optimizedDistanceKm = BigDecimal.ZERO;

    @Builder.Default
    @Column(name = "assigned_orders", nullable = false)
    private Integer assignedOrders = 0;

    @Builder.Default
    @Column(name = "unassigned_orders", nullable = false)
    private Integer unassignedOrders = 0;

    @Builder.Default
    @Column(name = "vehicles_used", nullable = false)
    private Integer vehiclesUsed = 0;

    @Builder.Default
    @Column(name = "total_duration_minutes", nullable = false)
    private Integer totalDurationMinutes = 0;

    @Builder.Default
    @Column(name = "time_window_violations", nullable = false)
    private Integer timeWindowViolations = 0;

    @Builder.Default
    @Column(name = "shift_start_time", nullable = false, length = 8)
    private String shiftStartTime = "08:00";

    // ponytail: JSON TEXT column instead of a batch_unassigned_shipments table; normalize when SQL reporting by reason_code is needed
    @Column(name = "unassigned_shipments_json", columnDefinition = "TEXT")
    private String unassignedShipmentsJson;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "created_by", nullable = false, updatable = false)
    private User createdBy;

    @Builder.Default
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();
}
