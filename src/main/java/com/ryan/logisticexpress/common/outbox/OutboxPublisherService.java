package com.ryan.logisticexpress.common.outbox;

import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class OutboxPublisherService {

    public static final String AGGREGATE_SHIPMENT = "SHIPMENT";

    private final OutboxEventRepository outboxEventRepository;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Transactional
    public OutboxEvent publishShipmentStatusEvent(
            Shipment shipment,
            ShipmentStatus status,
            String reasonCode,
            UUID hubId,
            Instant occurredAt
    ) {
        if (shipment == null || shipment.getId() == null || status == null) {
            return null;
        }
        Instant timestamp = occurredAt != null ? occurredAt : Instant.now();
        // Keep outbox payload strictly free of personal data
        Map<String, Object> payloadMap = new LinkedHashMap<>();
        payloadMap.put("shipmentId", shipment.getId().toString());
        payloadMap.put("trackingCode", shipment.getTrackingCode());
        payloadMap.put("status", status.name());
        if (hubId != null) {
            payloadMap.put("hubId", hubId.toString());
        }
        if (reasonCode != null && !reasonCode.isBlank()) {
            payloadMap.put("reasonCode", reasonCode.trim());
        }
        payloadMap.put("occurredAt", timestamp.toString());

        OutboxEvent event = OutboxEvent.builder()
                .aggregateType(AGGREGATE_SHIPMENT)
                .aggregateId(shipment.getId())
                .eventType("SHIPMENT_STATUS_" + status.name())
                .payload(objectMapper.writeValueAsString(payloadMap))
                .status(OutboxEvent.OutboxStatus.PENDING)
                .retryCount(0)
                .build();
        return outboxEventRepository.save(event);
    }
}
