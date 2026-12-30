package com.ryan.logisticexpress.hub.dto;

import com.ryan.logisticexpress.address.dto.WardResponse;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record HubResponse(
        UUID id,
        String code,
        String name,
        HubLevel level,
        UUID parentHubId,
        UUID addressId,
        BigDecimal lat,
        BigDecimal lng,
        List<String> assignedWardCodes,
        List<AssignedWardSummary> assignedWards,
        Instant createdAt,
        Instant updatedAt
) {
    public record AssignedWardSummary(
            String code,
            String name,
            String provinceCode
    ) {
        public static AssignedWardSummary from(WardResponse ward) {
            return new AssignedWardSummary(ward.code(), ward.name(), ward.provinceCode());
        }
    }

    public static HubResponse fromWards(Hub hub, List<WardResponse> wards) {
        List<WardResponse> safeWards = wards != null ? wards : List.of();
        List<String> codes = safeWards.stream().map(WardResponse::code).toList();
        List<AssignedWardSummary> summaries = safeWards.stream().map(AssignedWardSummary::from).toList();
        return new HubResponse(
                hub.getId(),
                hub.getCode(),
                hub.getName(),
                hub.getLevel(),
                hub.getParentHub() != null ? hub.getParentHub().getId() : null,
                hub.getAddressId(),
                hub.getLat(),
                hub.getLng(),
                codes,
                summaries,
                hub.getCreatedAt(),
                hub.getUpdatedAt()
        );
    }

    public static HubResponse from(Hub hub, List<String> assignedWardCodes) {
        return new HubResponse(
                hub.getId(),
                hub.getCode(),
                hub.getName(),
                hub.getLevel(),
                hub.getParentHub() != null ? hub.getParentHub().getId() : null,
                hub.getAddressId(),
                hub.getLat(),
                hub.getLng(),
                assignedWardCodes != null ? assignedWardCodes : List.of(),
                List.of(),
                hub.getCreatedAt(),
                hub.getUpdatedAt()
        );
    }

    public static HubResponse from(Hub hub) {
        return fromWards(hub, List.of());
    }
}
