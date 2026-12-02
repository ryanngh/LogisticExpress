package com.ryan.logisticexpress.analytics;

import com.ryan.logisticexpress.analytics.dto.AnalyticsDtos.AnalyticsOverviewResponse;
import com.ryan.logisticexpress.analytics.service.KpiDashboardService;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.UUID;

@RestController
@RequestMapping("/api/ops/analytics")
@RequiredArgsConstructor
public class AnalyticsController {

    private final KpiDashboardService kpiDashboardService;

    @GetMapping("/overview")
    @PreAuthorize("hasAnyRole('ADMIN', 'MANAGER', 'DISPATCHER', 'ACCOUNTANT', 'HUB_STAFF')")
    public ResponseEntity<AnalyticsOverviewResponse> getOverview(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @RequestParam(required = false) UUID hubId,
            @RequestParam(required = false) String serviceTypeCode
    ) {
        return ResponseEntity.ok(kpiDashboardService.getOverview(fromDate, toDate, hubId, serviceTypeCode));
    }
}
