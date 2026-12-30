package com.ryan.logisticexpress.analytics;

import com.ryan.logisticexpress.analytics.dto.AnalyticsDtos.AnalyticsOverviewResponse;
import com.ryan.logisticexpress.analytics.dto.AnalyticsDtos.OperationalKpi;
import com.ryan.logisticexpress.analytics.service.KpiDashboardService;
import com.ryan.logisticexpress.hub.service.HubScopeService;
import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.Role;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.Set;
import java.util.UUID;

@RestController
@RequestMapping("/api/ops/analytics")
@RequiredArgsConstructor
public class AnalyticsController {

    private final KpiDashboardService kpiDashboardService;
    private final HubScopeService hubScopeService;

    @GetMapping("/overview")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER', 'ACCOUNTANT')")
    public ResponseEntity<AnalyticsOverviewResponse> getOverview(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @RequestParam(required = false) UUID hubId,
            @RequestParam(required = false) String serviceTypeCode,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        User actor = hubScopeService.getActorOrThrow(user != null ? user.getId() : null);
        Set<UUID> viewableHubIds = hubScopeService.resolveViewableHubIds(actor, hubId);
        AnalyticsOverviewResponse response = kpiDashboardService.getOverview(fromDate, toDate, viewableHubIds, serviceTypeCode);
        if (!hubScopeService.isGlobalReadRole(actor) && !actor.hasRole(Role.ROLE_ACCOUNTANT) && response.kpi() != null) {
            OperationalKpi kpi = response.kpi();
            BigDecimal zero = BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);
            OperationalKpi sanitized = new OperationalKpi(
                    kpi.totalShipments(),
                    kpi.deliveredCount(),
                    kpi.firstAttemptDeliveredCount(),
                    kpi.firstAttemptSuccessRate(),
                    kpi.returnCount(),
                    kpi.returnRate(),
                    zero,
                    zero,
                    kpi.avgDeliveryHours(),
                    kpi.optimizationBatchCount(),
                    kpi.baselineDistanceKm(),
                    kpi.optimizedDistanceKm(),
                    kpi.distanceSavedKm(),
                    kpi.distanceSavedPercent(),
                    kpi.totalTimeWindowViolations(),
                    kpi.slaOnTrack(),
                    kpi.slaAtRisk(),
                    kpi.slaOverdue()
            );
            response = new AnalyticsOverviewResponse(
                    response.fromDate(),
                    response.toDate(),
                    response.statusCounts(),
                    response.dailyVolumes(),
                    sanitized
            );
        }
        return ResponseEntity.ok(response);
    }
}
