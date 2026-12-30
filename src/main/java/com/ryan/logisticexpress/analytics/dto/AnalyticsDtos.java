package com.ryan.logisticexpress.analytics.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

public final class AnalyticsDtos {

    private AnalyticsDtos() {
    }

    public record DailyVolumePoint(
            LocalDate date,
            long total,
            long delivered,
            long inProgress,
            long failedOrReturned
    ) {
    }

    public record OperationalKpi(
            long totalShipments,
            long deliveredCount,
            long firstAttemptDeliveredCount,
            BigDecimal firstAttemptSuccessRate,
            long returnCount,
            BigDecimal returnRate,
            BigDecimal totalShippingRevenue,
            BigDecimal avgCostPerOrder,
            BigDecimal avgDeliveryHours,
            long optimizationBatchCount,
            BigDecimal baselineDistanceKm,
            BigDecimal optimizedDistanceKm,
            BigDecimal distanceSavedKm,
            BigDecimal distanceSavedPercent,
            long totalTimeWindowViolations,
            long slaOnTrack,
            long slaAtRisk,
            long slaOverdue
    ) {
        public OperationalKpi(
                long totalShipments,
                long deliveredCount,
                long firstAttemptDeliveredCount,
                BigDecimal firstAttemptSuccessRate,
                long returnCount,
                BigDecimal returnRate,
                BigDecimal totalShippingRevenue,
                BigDecimal avgCostPerOrder,
                BigDecimal avgDeliveryHours,
                long optimizationBatchCount,
                BigDecimal baselineDistanceKm,
                BigDecimal optimizedDistanceKm,
                BigDecimal distanceSavedKm,
                BigDecimal distanceSavedPercent,
                long totalTimeWindowViolations
        ) {
            this(totalShipments, deliveredCount, firstAttemptDeliveredCount, firstAttemptSuccessRate,
                    returnCount, returnRate, totalShippingRevenue, avgCostPerOrder, avgDeliveryHours,
                    optimizationBatchCount, baselineDistanceKm, optimizedDistanceKm, distanceSavedKm,
                    distanceSavedPercent, totalTimeWindowViolations, 0L, 0L, 0L);
        }
    }

    public record AnalyticsOverviewResponse(
            LocalDate fromDate,
            LocalDate toDate,
            Map<String, Long> statusCounts,
            List<DailyVolumePoint> dailyVolumes,
            OperationalKpi kpi
    ) {
    }
}
