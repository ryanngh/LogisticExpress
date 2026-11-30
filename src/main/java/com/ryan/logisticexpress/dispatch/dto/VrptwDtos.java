package com.ryan.logisticexpress.dispatch.dto;

import com.ryan.logisticexpress.dispatch.entity.OptimizationBatch;
import com.ryan.logisticexpress.dispatch.enums.RouteStatus;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;

public final class VrptwDtos {

    private VrptwDtos() {
    }

    public record OptimizeDispatchRequest(
            UUID hubId,
            LocalDate routeDate,
            LocalTime shiftStartTime,
            List<UUID> shipperIds
    ) {
    }

    public record WardClusterDto(
            String wardCode,
            String wardName,
            int shipmentCount,
            int totalWeightGram,
            List<UUID> shipmentIds
    ) {
    }

    public record PlannedStopDto(
            UUID stopId,
            UUID shipmentId,
            String trackingCode,
            int stopSequence,
            Integer plannedEtaMinutes,
            String etaLabel,
            Integer timeWindowStartMin,
            Integer timeWindowEndMin,
            String wardCode,
            String serviceTypeCode,
            BigDecimal lat,
            BigDecimal lng,
            String addressSummary,
            int weightGram
    ) {
    }

    public record PlannedRouteDto(
            UUID routeId,
            UUID shipperId,
            String shipperUsername,
            String shipperFullName,
            String vehiclePlate,
            RouteStatus status,
            BigDecimal optimizedDistanceKm,
            int totalParcels,
            int totalWeightGram,
            int durationMinutes,
            List<PlannedStopDto> stops
    ) {
    }

    public record OptimizationBatchResponse(
            UUID id,
            UUID hubId,
            String hubCode,
            String hubName,
            BigDecimal hubLat,
            BigDecimal hubLng,
            LocalDate routeDate,
            String solverStatus,
            BigDecimal baselineDistanceKm,
            BigDecimal optimizedDistanceKm,
            BigDecimal savingsPercent,
            int assignedOrders,
            int unassignedOrders,
            int vehiclesUsed,
            int totalDurationMinutes,
            int timeWindowViolations,
            Instant createdAt,
            List<WardClusterDto> clusters,
            List<PlannedRouteDto> routes,
            List<UUID> unassignedShipmentIds
    ) {
        public static BigDecimal computeSavingsPercent(BigDecimal baseline, BigDecimal optimized) {
            if (baseline == null || baseline.compareTo(BigDecimal.ZERO) <= 0 || optimized == null) {
                return BigDecimal.ZERO;
            }
            return baseline.subtract(optimized)
                    .multiply(BigDecimal.valueOf(100))
                    .divide(baseline, 2, RoundingMode.HALF_UP);
        }

        public static OptimizationBatchResponse fromSummary(
                OptimizationBatch batch,
                BigDecimal hubLat,
                BigDecimal hubLng,
                List<WardClusterDto> clusters,
                List<PlannedRouteDto> routes,
                List<UUID> unassignedShipmentIds
        ) {
            return new OptimizationBatchResponse(
                    batch.getId(),
                    batch.getHub().getId(),
                    batch.getHub().getCode(),
                    batch.getHub().getName(),
                    hubLat,
                    hubLng,
                    batch.getRouteDate(),
                    batch.getSolverStatus(),
                    batch.getBaselineDistanceKm(),
                    batch.getOptimizedDistanceKm(),
                    computeSavingsPercent(batch.getBaselineDistanceKm(), batch.getOptimizedDistanceKm()),
                    batch.getAssignedOrders(),
                    batch.getUnassignedOrders(),
                    batch.getVehiclesUsed(),
                    batch.getTotalDurationMinutes(),
                    batch.getTimeWindowViolations(),
                    batch.getCreatedAt(),
                    clusters,
                    routes,
                    unassignedShipmentIds
            );
        }
    }
}
