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
            long totalTimeWindowViolations
    ) {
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
