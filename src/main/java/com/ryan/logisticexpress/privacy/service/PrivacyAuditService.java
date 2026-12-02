package com.ryan.logisticexpress.privacy.service;

import com.ryan.logisticexpress.privacy.entity.DataAccessAuditLog;
import com.ryan.logisticexpress.privacy.enums.SensitiveFieldType;
import com.ryan.logisticexpress.privacy.repository.DataAccessAuditLogRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class PrivacyAuditService {

    private final DataAccessAuditLogRepository auditLogRepository;

    @Transactional
    public void recordFullPiiReveal(
            UUID actorUserId,
            UUID shipmentId,
            boolean revealedSender,
            boolean revealedReceiver,
            String purpose,
            String ipAddress
    ) {
        if (actorUserId == null || shipmentId == null || (!revealedSender && !revealedReceiver)) {
            return;
        }
        String resolvedPurpose = StringUtils.hasText(purpose) ? purpose.trim() : "FULL_PII_ACCESS";
        String resolvedIp = StringUtils.hasText(ipAddress) ? ipAddress.trim() : resolveCurrentRequestIp();
        Instant now = Instant.now();

        List<DataAccessAuditLog> entries = new ArrayList<>(4);
        if (revealedSender) {
            entries.add(buildEntry(actorUserId, shipmentId, SensitiveFieldType.SENDER_PHONE, resolvedPurpose, resolvedIp, now));
            entries.add(buildEntry(actorUserId, shipmentId, SensitiveFieldType.SENDER_ADDRESS, resolvedPurpose, resolvedIp, now));
        }
        if (revealedReceiver) {
            entries.add(buildEntry(actorUserId, shipmentId, SensitiveFieldType.RECEIVER_PHONE, resolvedPurpose, resolvedIp, now));
            entries.add(buildEntry(actorUserId, shipmentId, SensitiveFieldType.RECEIVER_ADDRESS, resolvedPurpose, resolvedIp, now));
        }
        auditLogRepository.saveAll(entries);
    }

    @Transactional(readOnly = true)
    public Page<DataAccessAuditLog> listAuditLogs(UUID shipmentId, UUID actorUserId, Pageable pageable) {
        if (shipmentId != null && actorUserId != null) {
            return auditLogRepository.findByShipmentIdAndActorUserIdOrderByAccessedAtDesc(shipmentId, actorUserId, pageable);
        }
        if (shipmentId != null) {
            return auditLogRepository.findByShipmentIdOrderByAccessedAtDesc(shipmentId, pageable);
        }
        if (actorUserId != null) {
            return auditLogRepository.findByActorUserIdOrderByAccessedAtDesc(actorUserId, pageable);
        }
        return auditLogRepository.findAllByOrderByAccessedAtDesc(pageable);
    }

    private DataAccessAuditLog buildEntry(
            UUID actorUserId,
            UUID shipmentId,
            SensitiveFieldType field,
            String purpose,
            String ipAddress,
            Instant now
    ) {
        return DataAccessAuditLog.builder()
                .actorUserId(actorUserId)
                .shipmentId(shipmentId)
                .fieldAccessed(field)
                .purpose(purpose)
                .ipAddress(ipAddress)
                .accessedAt(now)
                .build();
    }

    private String resolveCurrentRequestIp() {
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs) {
            return attrs.getRequest().getRemoteAddr();
        }
        return null;
    }
}
