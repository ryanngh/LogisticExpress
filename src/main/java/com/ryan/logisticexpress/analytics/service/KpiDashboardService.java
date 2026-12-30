package com.ryan.logisticexpress.analytics.service;

import com.ryan.logisticexpress.analytics.dto.AnalyticsDtos.AnalyticsOverviewResponse;
import com.ryan.logisticexpress.analytics.dto.AnalyticsDtos.DailyVolumePoint;
import com.ryan.logisticexpress.analytics.dto.AnalyticsDtos.OperationalKpi;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class KpiDashboardService {

    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final BigDecimal HUNDRED = new BigDecimal("100");

    private final JdbcTemplate jdbcTemplate;

    @Transactional(readOnly = true)
    public AnalyticsOverviewResponse getOverview(
            LocalDate fromDate,
            LocalDate toDate,
            UUID hubId,
            String serviceTypeCode
    ) {
        return getOverview(fromDate, toDate, hubId != null ? List.of(hubId) : null, serviceTypeCode);
    }

    @Transactional(readOnly = true)
    public AnalyticsOverviewResponse getOverview(
            LocalDate fromDate,
            LocalDate toDate,
            Collection<UUID> hubIds,
            String serviceTypeCode
    ) {
        LocalDate effectiveTo = toDate != null ? toDate : LocalDate.now(VN_ZONE);
        LocalDate effectiveFrom = fromDate != null ? fromDate : effectiveTo.minusDays(29);
        if (effectiveFrom.isAfter(effectiveTo)) {
            LocalDate swap = effectiveFrom;
            effectiveFrom = effectiveTo;
            effectiveTo = swap;
        }

        Instant startInclusive = effectiveFrom.atStartOfDay(VN_ZONE).toInstant();
        Instant endExclusive = effectiveTo.plusDays(1).atStartOfDay(VN_ZONE).toInstant();

        StringBuilder shipmentWhere = new StringBuilder(" WHERE s.created_at >= ? AND s.created_at < ? ");
        List<Object> shipmentArgs = new ArrayList<>();
        shipmentArgs.add(Timestamp.from(startInclusive));
        shipmentArgs.add(Timestamp.from(endExclusive));

        if (hubIds != null) {
            if (hubIds.isEmpty()) {
                shipmentWhere.append(" AND 1 = 0 ");
            } else {
                String placeholders = String.join(", ", Collections.nCopies(hubIds.size(), "?"));
                shipmentWhere.append(" AND (s.origin_hub_id IN (").append(placeholders)
                        .append(") OR s.dest_hub_id IN (").append(placeholders)
                        .append(") OR s.current_hub_id IN (").append(placeholders).append(")) ");
                shipmentArgs.addAll(hubIds);
                shipmentArgs.addAll(hubIds);
                shipmentArgs.addAll(hubIds);
            }
        }
        String cleanService = (serviceTypeCode != null && !serviceTypeCode.isBlank())
                ? serviceTypeCode.trim().toUpperCase()
                : null;
        if (cleanService != null) {
            shipmentWhere.append(" AND st.code = ? ");
            shipmentArgs.add(cleanService);
        }

        String fromJoin = " FROM shipments s JOIN service_types st ON st.id = s.service_type_id ";

        Map<String, Long> statusCounts = new LinkedHashMap<>();
        for (ShipmentStatus status : ShipmentStatus.values()) {
            statusCounts.put(status.name(), 0L);
        }
        jdbcTemplate.query(
                "SELECT s.current_status, COUNT(*) AS cnt" + fromJoin + shipmentWhere + " GROUP BY s.current_status",
                rs -> {
                    statusCounts.put(rs.getString("current_status"), rs.getLong("cnt"));
                },
                shipmentArgs.toArray()
        );

        List<DailyVolumePoint> dailyVolumes = jdbcTemplate.query(
                """
                SELECT DATE(s.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh') AS bucket_date,
                       COUNT(*) AS total_cnt,
                       COUNT(*) FILTER (WHERE s.current_status = 'DELIVERED') AS delivered_cnt,
                       COUNT(*) FILTER (WHERE s.current_status IN (
                           'DELIVERY_FAILED', 'REFUSED', 'ON_HOLD_FOR_RETURN',
                           'RETURN_INITIATED', 'IN_RETURN_TRANSIT', 'RETURNED', 'CANCELLED'
                       )) AS failed_return_cnt
                """ + fromJoin + shipmentWhere + " GROUP BY bucket_date ORDER BY bucket_date ASC",
                (rs, rowNum) -> {
                    Date sqlDate = rs.getDate("bucket_date");
                    long total = rs.getLong("total_cnt");
                    long delivered = rs.getLong("delivered_cnt");
                    long failedOrReturned = rs.getLong("failed_return_cnt");
                    long inProgress = Math.max(0L, total - delivered - failedOrReturned);
                    return new DailyVolumePoint(
                            sqlDate.toLocalDate(),
                            total,
                            delivered,
                            inProgress,
                            failedOrReturned
                    );
                },
                shipmentArgs.toArray()
        );

        ShipmentAggregate agg = jdbcTemplate.queryForObject(
                """
                SELECT COUNT(*) AS total_cnt,
                       COUNT(*) FILTER (WHERE s.current_status = 'DELIVERED') AS delivered_cnt,
                       COUNT(*) FILTER (WHERE s.current_status = 'DELIVERED' AND s.attempt_count = 0 AND s.rescue_count = 0) AS first_attempt_cnt,
                       COUNT(*) FILTER (WHERE s.current_status IN (
                           'DELIVERED', 'DELIVERY_FAILED', 'REFUSED', 'ON_HOLD_FOR_RETURN',
                           'RETURN_INITIATED', 'IN_RETURN_TRANSIT', 'RETURNED'
                       )) AS attempted_cnt,
                       COUNT(*) FILTER (WHERE s.current_status IN (
                           'ON_HOLD_FOR_RETURN', 'RETURN_INITIATED', 'IN_RETURN_TRANSIT', 'RETURNED'
                       )) AS return_cnt,
                        COUNT(*) FILTER (WHERE s.current_status <> 'CANCELLED') AS active_total_cnt,
                        COUNT(*) FILTER (WHERE s.current_status NOT IN ('DELIVERED', 'RETURNED', 'CANCELLED')
                            AND s.sla_deadline IS NOT NULL AND s.sla_deadline <= NOW()) AS sla_overdue_cnt,
                        COUNT(*) FILTER (WHERE s.current_status NOT IN ('DELIVERED', 'RETURNED', 'CANCELLED')
                            AND s.sla_deadline IS NOT NULL AND s.sla_deadline > NOW()
                            AND s.sla_deadline <= NOW() + INTERVAL '4 hours') AS sla_at_risk_cnt,
                        COUNT(*) FILTER (WHERE s.current_status NOT IN ('DELIVERED', 'RETURNED', 'CANCELLED')
                            AND (s.sla_deadline IS NULL OR s.sla_deadline > NOW() + INTERVAL '4 hours')) AS sla_on_track_cnt,
                        COALESCE(SUM(
                            CASE
                                WHEN s.current_status = 'CANCELLED' THEN 0
                                WHEN s.current_status = 'RETURNED' THEN s.shipping_fee + s.return_fee
                                ELSE s.shipping_fee
                            END
                        ), 0) AS total_revenue,
                       COALESCE(AVG(EXTRACT(EPOCH FROM (s.delivered_at - s.created_at)) / 3600.0)
                           FILTER (WHERE s.current_status = 'DELIVERED' AND s.delivered_at IS NOT NULL AND s.delivered_at >= s.created_at), 0) AS avg_hours
                """ + fromJoin + shipmentWhere,
                (rs, rowNum) -> new ShipmentAggregate(
                        rs.getLong("total_cnt"),
                        rs.getLong("delivered_cnt"),
                        rs.getLong("first_attempt_cnt"),
                        rs.getLong("attempted_cnt"),
                        rs.getLong("return_cnt"),
                        rs.getLong("active_total_cnt"),
                        nonNull(rs.getBigDecimal("total_revenue")),
                        nonNull(rs.getBigDecimal("avg_hours")).setScale(2, RoundingMode.HALF_UP),
                        rs.getLong("sla_on_track_cnt"),
                        rs.getLong("sla_at_risk_cnt"),
                        rs.getLong("sla_overdue_cnt")
                ),
                shipmentArgs.toArray()
        );

        StringBuilder batchWhere = new StringBuilder(" WHERE ob.route_date >= ? AND ob.route_date <= ? ");
        List<Object> batchArgs = new ArrayList<>();
        batchArgs.add(Date.valueOf(effectiveFrom));
        batchArgs.add(Date.valueOf(effectiveTo));
        if (hubIds != null) {
            if (hubIds.isEmpty()) {
                batchWhere.append(" AND 1 = 0 ");
            } else {
                String placeholders = String.join(", ", Collections.nCopies(hubIds.size(), "?"));
                batchWhere.append(" AND ob.hub_id IN (").append(placeholders).append(") ");
                batchArgs.addAll(hubIds);
            }
        }

        BatchAggregate batchAgg = jdbcTemplate.queryForObject(
                """
                SELECT COUNT(*) AS batch_cnt,
                       COALESCE(SUM(ob.baseline_distance_km), 0) AS baseline_km,
                       COALESCE(SUM(ob.optimized_distance_km), 0) AS optimized_km,
                       COALESCE(SUM(ob.time_window_violations), 0) AS violations_cnt
                FROM optimization_batches ob
                """ + batchWhere,
                (rs, rowNum) -> new BatchAggregate(
                        rs.getLong("batch_cnt"),
                        nonNull(rs.getBigDecimal("baseline_km")),
                        nonNull(rs.getBigDecimal("optimized_km")),
                        rs.getLong("violations_cnt")
                ),
                batchArgs.toArray()
        );

        // ponytail: avgCostPerOrder derives from shipping_fee (+ return_fee on RETURNED) over active (non-CANCELLED) shipments
        BigDecimal avgCostPerOrder = agg.activeTotal() > 0
                ? agg.totalRevenue().divide(BigDecimal.valueOf(agg.activeTotal()), 2, RoundingMode.HALF_UP)
                : BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);

        BigDecimal firstAttemptRate = percent(agg.firstAttemptDelivered(), agg.attempted());
        BigDecimal returnRate = percent(agg.returnCount(), agg.activeTotal());

        BigDecimal savedKm = batchAgg.baselineKm().subtract(batchAgg.optimizedKm()).setScale(2, RoundingMode.HALF_UP);
        BigDecimal savedPct = batchAgg.baselineKm().compareTo(BigDecimal.ZERO) > 0
                ? savedKm.multiply(HUNDRED).divide(batchAgg.baselineKm(), 2, RoundingMode.HALF_UP)
                : BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);

        OperationalKpi kpi = new OperationalKpi(
                agg.total(),
                agg.delivered(),
                agg.firstAttemptDelivered(),
                firstAttemptRate,
                agg.returnCount(),
                returnRate,
                agg.totalRevenue().setScale(2, RoundingMode.HALF_UP),
                avgCostPerOrder,
                agg.avgHours(),
                batchAgg.batchCount(),
                batchAgg.baselineKm().setScale(2, RoundingMode.HALF_UP),
                batchAgg.optimizedKm().setScale(2, RoundingMode.HALF_UP),
                savedKm,
                savedPct,
                batchAgg.violations(),
                agg.slaOnTrack(),
                agg.slaAtRisk(),
                agg.slaOverdue()
        );

        return new AnalyticsOverviewResponse(effectiveFrom, effectiveTo, statusCounts, dailyVolumes, kpi);
    }

    private BigDecimal percent(long numerator, long denominator) {
        if (denominator <= 0L) {
            return BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);
        }
        return BigDecimal.valueOf(numerator)
                .multiply(HUNDRED)
                .divide(BigDecimal.valueOf(denominator), 2, RoundingMode.HALF_UP);
    }

    private BigDecimal nonNull(BigDecimal val) {
        return val != null ? val : BigDecimal.ZERO;
    }

    private record ShipmentAggregate(
            long total,
            long delivered,
            long firstAttemptDelivered,
            long attempted,
            long returnCount,
            long activeTotal,
            BigDecimal totalRevenue,
            BigDecimal avgHours,
            long slaOnTrack,
            long slaAtRisk,
            long slaOverdue
    ) {
    }

    private record BatchAggregate(
            long batchCount,
            BigDecimal baselineKm,
            BigDecimal optimizedKm,
            long violations
    ) {
    }
}
