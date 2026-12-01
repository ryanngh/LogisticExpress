package com.ryan.logisticexpress.common.outbox;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Slf4j
@Component
public class OutboxPoller {

    private static final int MAX_RETRIES = 5;
    private static final int BATCH_SIZE = 50;
    private static final Duration LOCK_TIMEOUT = Duration.ofMinutes(5);
    private static final long BASE_BACKOFF_SECONDS = 30L;
    private static final List<String> ALLOWED_TRACKING_FIELDS = List.of(
            "shipmentId",
            "trackingCode",
            "status",
            "hubId",
            "reasonCode",
            "occurredAt"
    );

    private final OutboxEventRepository outboxEventRepository;
    private final TransactionTemplate transactionTemplate;
    private final SimpMessagingTemplate messagingTemplate;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public OutboxPoller(
            OutboxEventRepository outboxEventRepository,
            TransactionTemplate transactionTemplate
    ) {
        this(outboxEventRepository, transactionTemplate, null);
    }

    @Autowired
    public OutboxPoller(
            OutboxEventRepository outboxEventRepository,
            TransactionTemplate transactionTemplate,
            @Autowired(required = false) SimpMessagingTemplate messagingTemplate
    ) {
        this.outboxEventRepository = outboxEventRepository;
        this.transactionTemplate = transactionTemplate;
        this.messagingTemplate = messagingTemplate;
    }

    @Scheduled(fixedDelayString = "${app.outbox.poll-delay-ms:5000}")
    public void scheduledPoll() {
        processPendingEvents();
    }

    public int processPendingEvents() {
        Integer processed = transactionTemplate.execute(status -> {
            Instant now = Instant.now();
            Instant lockCutoff = now.minus(LOCK_TIMEOUT);
            List<OutboxEvent> dueEvents = outboxEventRepository.findDueEventsForUpdate(
                    now,
                    lockCutoff,
                    MAX_RETRIES,
                    BATCH_SIZE
            );
            if (dueEvents.isEmpty()) {
                return 0;
            }

            int publishedCount = 0;
            for (OutboxEvent event : dueEvents) {
                event.lock(now);
                try {
                    dispatchNotification(event);
                    event.markPublished(Instant.now());
                    publishedCount++;
                } catch (Exception ex) {
                    int nextAttempt = (event.getRetryCount() != null ? event.getRetryCount() : 0) + 1;
                    long delaySeconds = BASE_BACKOFF_SECONDS * (1L << Math.min(nextAttempt - 1, 6));
                    event.markFailed(ex.getMessage(), Instant.now().plusSeconds(delaySeconds));
                    log.warn("Outbox notification dispatch failed id={} type={} retry={}: {}",
                            event.getId(), event.getEventType(), nextAttempt, ex.getMessage());
                }
            }
            outboxEventRepository.saveAll(dueEvents);
            return publishedCount;
        });
        return processed != null ? processed : 0;
    }

    protected void dispatchNotification(OutboxEvent event) {
        log.info("[SIMULATED NOTIFICATION][SMS/EMAIL/IN-APP] eventType={} aggregateId={} payload={}",
                event.getEventType(), event.getAggregateId(), event.getPayload());
        publishLiveTrackingIfApplicable(event);
    }

    private void publishLiveTrackingIfApplicable(OutboxEvent event) {
        if (messagingTemplate == null
                || !OutboxPublisherService.AGGREGATE_SHIPMENT.equals(event.getAggregateType())
                || event.getPayload() == null
                || event.getPayload().isBlank()) {
            return;
        }
        JsonNode root = objectMapper.readTree(event.getPayload());
        JsonNode codeNode = root.get("trackingCode");
        if (codeNode == null || codeNode.asString().isBlank()) {
            return;
        }
        String trackingCode = codeNode.asString().trim().toUpperCase();
        Map<String, Object> safePayload = new LinkedHashMap<>();
        for (String field : ALLOWED_TRACKING_FIELDS) {
            JsonNode node = root.get(field);
            if (node != null && !node.isNull()) {
                safePayload.put(field, node.asString());
            }
        }
        safePayload.put("eventType", event.getEventType());
        messagingTemplate.convertAndSend("/topic/tracking/" + trackingCode, (Object) safePayload);
    }
}
