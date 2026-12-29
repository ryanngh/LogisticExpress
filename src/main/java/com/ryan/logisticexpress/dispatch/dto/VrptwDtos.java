package com.ryan.logisticexpress.dispatch.dto;

import com.ryan.logisticexpress.dispatch.entity.OptimizationBatch;
import com.ryan.logisticexpress.dispatch.enums.RouteStatus;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public final class VrptwDtos {

    private VrptwDtos() {
    }

    public record OptimizeDispatchRequest(
            UUID hubId,
            LocalDate routeDate,
            java.time.LocalTime shiftStartTime,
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

    public record ShipperCapacitySummaryDto(
            UUID shipperId,
            String username,
            String fullName,
            String vehiclePlate,
            int maxWeightGram,
            int maxOrdersPerShift
    ) {
    }

    public record VrptwPreviewResponse(
            UUID hubId,
            String hubCode,
            String hubName,
            BigDecimal hubLat,
            BigDecimal hubLng,
            int totalCandidateOrders,
            int missingCoordinateOrders,
            int activeShippersCount,
            int totalMaxWeightGram,
            int totalMaxOrdersCapacity,
            List<WardClusterDto> clusters,
            List<ShipperCapacitySummaryDto> shippers
    ) {
    }

    public record UnassignedShipmentDto(
            UUID shipmentId,
            String trackingCode,
            int weightGram,
            String serviceTypeCode,
            String wardName,
            String addressSummary,
            String timeWindowLabel,
            String reasonCode,
            String reasonMessage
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
            int weightGram,
            String receiverName,
            String wardName,
            String timeWindowLabel,
            String stopStatus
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
            List<PlannedStopDto> stops,
            int maxWeightGram,
            int maxOrdersPerShift,
            String startHubCode,
            String startHubName,
            String returnEtaLabel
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
            List<UUID> unassignedShipmentIds,
            int totalCandidateOrders,
            int routesCount,
            String shiftStartTime,
            List<UnassignedShipmentDto> unassignedShipments,
            List<String> constraintWarnings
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
            return fromSummary(
                    batch,
                    hubLat,
                    hubLng,
                    clusters,
                    routes,
                    unassignedShipmentIds,
                    batch.getShiftStartTime(),
                    List.of(),
                    List.of()
            );
        }

        public static OptimizationBatchResponse fromSummary(
                OptimizationBatch batch,
                BigDecimal hubLat,
                BigDecimal hubLng,
                List<WardClusterDto> clusters,
                List<PlannedRouteDto> routes,
                List<UUID> unassignedShipmentIds,
                String shiftStartTime,
                List<UnassignedShipmentDto> unassignedShipments,
                List<String> constraintWarnings
        ) {
            int assigned = batch.getAssignedOrders() != null ? batch.getAssignedOrders() : 0;
            int unassigned = batch.getUnassignedOrders() != null ? batch.getUnassignedOrders() : 0;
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
                    assigned,
                    unassigned,
                    batch.getVehiclesUsed() != null ? batch.getVehiclesUsed() : 0,
                    batch.getTotalDurationMinutes() != null ? batch.getTotalDurationMinutes() : 0,
                    batch.getTimeWindowViolations() != null ? batch.getTimeWindowViolations() : 0,
                    batch.getCreatedAt(),
                    clusters != null ? clusters : List.of(),
                    routes != null ? routes : List.of(),
                    unassignedShipmentIds != null ? unassignedShipmentIds : List.of(),
                    assigned + unassigned,
                    routes != null ? routes.size() : 0,
                    shiftStartTime != null ? shiftStartTime : "08:00",
                    unassignedShipments != null ? unassignedShipments : List.of(),
                    constraintWarnings != null ? constraintWarnings : List.of()
            );
        }
    }
}
