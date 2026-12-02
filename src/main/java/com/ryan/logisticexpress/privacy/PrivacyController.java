package com.ryan.logisticexpress.privacy;

import com.ryan.logisticexpress.privacy.entity.DataAccessAuditLog;
import com.ryan.logisticexpress.privacy.enums.SensitiveFieldType;
import com.ryan.logisticexpress.privacy.service.PrivacyAuditService;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.web.PageableDefault;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.UUID;

@RestController
@RequestMapping("/api/ops/privacy")
@RequiredArgsConstructor
public class PrivacyController {

    private final PrivacyAuditService privacyAuditService;

    @GetMapping("/audit-logs")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Page<AuditLogResponse>> listAuditLogs(
            @RequestParam(required = false) UUID shipmentId,
            @RequestParam(required = false) UUID actorUserId,
            @PageableDefault(size = 20, sort = "accessedAt", direction = Sort.Direction.DESC) Pageable pageable
    ) {
        Page<AuditLogResponse> page = privacyAuditService.listAuditLogs(shipmentId, actorUserId, pageable)
                .map(AuditLogResponse::from);
        return ResponseEntity.ok(page);
    }

    public record AuditLogResponse(
            UUID id,
            UUID actorUserId,
            UUID shipmentId,
            SensitiveFieldType fieldAccessed,
            String purpose,
            String ipAddress,
            Instant accessedAt
    ) {
        public static AuditLogResponse from(DataAccessAuditLog log) {
            return new AuditLogResponse(
                    log.getId(),
                    log.getActorUserId(),
                    log.getShipmentId(),
                    log.getFieldAccessed(),
                    log.getPurpose(),
                    log.getIpAddress(),
                    log.getAccessedAt()
            );
        }
    }
}
