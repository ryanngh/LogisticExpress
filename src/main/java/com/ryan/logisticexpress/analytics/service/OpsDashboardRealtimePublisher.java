package com.ryan.logisticexpress.analytics.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

/**
 * Publishes sanitized (PII-free) operational events to /topic/ops/dashboard strictly after DB commit.
 */
@Slf4j
@Component
public class OpsDashboardRealtimePublisher {

    public static final String OPS_DASHBOARD_TOPIC = "/topic/ops/dashboard";

    private final ApplicationEventPublisher applicationEventPublisher;
    private final SimpMessagingTemplate messagingTemplate;

    public OpsDashboardRealtimePublisher(
            ApplicationEventPublisher applicationEventPublisher,
            @Autowired(required = false) SimpMessagingTemplate messagingTemplate
    ) {
        this.applicationEventPublisher = applicationEventPublisher;
        this.messagingTemplate = messagingTemplate;
    }

    public void publishShipmentCreated(String trackingCode, UUID hubId, String actorRole) {
        publish(new OpsDashboardEvent(
                UUID.randomUUID(),
                "SHIPMENT_CREATED",
                trackingCode,
                "CREATED",
                null,
                hubId,
                null,
                actorRole,
                "Tạo vận đơn mới " + trackingCode,
                Instant.now()
        ));
    }

    public void publishShipmentStatusChanged(
            String trackingCode,
            String status,
            String previousStatus,
            UUID hubId,
            String actorRole,
            String summary
    ) {
        publish(new OpsDashboardEvent(
                UUID.randomUUID(),
                "SHIPMENT_STATUS_CHANGED",
                trackingCode,
                status,
                previousStatus,
                hubId,
                null,
                actorRole,
                summary,
                Instant.now()
        ));
    }

    public void publishCodUpdated(
            String eventType,
            String trackingCode,
            UUID hubId,
            BigDecimal amount,
            String actorRole,
            String summary
    ) {
        publish(new OpsDashboardEvent(
                UUID.randomUUID(),
                eventType,
                trackingCode,
                null,
                null,
                hubId,
                amount,
                actorRole,
                summary,
                Instant.now()
        ));
    }

    public void publishDispatchUpdated(
            String eventType,
            UUID hubId,
            String actorRole,
            String summary
    ) {
        publish(new OpsDashboardEvent(
                UUID.randomUUID(),
                eventType,
                null,
                null,
                null,
                hubId,
                null,
                actorRole,
                summary,
                Instant.now()
        ));
    }

    private void publish(OpsDashboardEvent event) {
        if (applicationEventPublisher != null) {
            applicationEventPublisher.publishEvent(event);
        }
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = true)
    public void onDashboardEventAfterCommit(OpsDashboardEvent event) {
        if (messagingTemplate == null || event == null) {
            return;
        }
        try {
            messagingTemplate.convertAndSend(OPS_DASHBOARD_TOPIC, event);
        } catch (Exception ex) {
            log.warn("Failed to broadcast ops dashboard realtime event {}: {}", event.eventType(), ex.getMessage());
        }
    }

    public record OpsDashboardEvent(
            UUID eventId,
            String eventType,
            String trackingCode,
            String status,
            String previousStatus,
            UUID hubId,
            BigDecimal amount,
            String actorRole,
            String summary,
            Instant occurredAt
    ) {
    }
}
