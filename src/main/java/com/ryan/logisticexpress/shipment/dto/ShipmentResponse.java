package com.ryan.logisticexpress.shipment.dto;

import com.ryan.logisticexpress.address.dto.AddressResponse;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public record ShipmentResponse(
        UUID id,
        String trackingCode,
        UUID shopId,
        String serviceTypeCode,
        String serviceTypeName,
        ShipmentStatus currentStatus,
        UUID originHubId,
        String originHubName,
        UUID destHubId,
        String destHubName,
        UUID currentHubId,
        String currentHubName,
        UUID assignedPickupShipperId,
        String senderName,
        String senderPhone,
        AddressResponse pickupAddress,
        String receiverName,
        String receiverPhone,
        AddressResponse deliveryAddress,
        Integer actualWeightGram,
        Integer lengthCm,
        Integer widthCm,
        Integer heightCm,
        Integer chargeableWeightGram,
        BigDecimal declaredValue,
        BigDecimal codAmount,
        BigDecimal baseFee,
        BigDecimal shippingFee,
        BigDecimal insuranceFee,
        BigDecimal returnFee,
        FeePayer feePayer,
        BigDecimal amountToCollect,
        Integer deliveryTimeWindowStart,
        Integer deliveryTimeWindowEnd,
        LocalDate scheduledDeliveryDate,
        Integer pickupAttemptCount,
        Integer attemptCount,
        Integer rescueCount,
        Instant createdAt,
        Instant deliveredAt,
        Instant slaDeadline,
        String slaStatus,
        Long slaRemainingSeconds,
        Instant onHoldAt,
        Instant rescueDeadline,
        Instant serverTime,
        List<String> allowedActions
) {
    public static final long SLA_AT_RISK_SECONDS = 4L * 3600L;

    public static String computeSlaStatus(ShipmentStatus status, Instant slaDeadline, Instant now) {
        if (status == ShipmentStatus.CANCELLED) {
            return "CANCELLED";
        }
        if (status == ShipmentStatus.DELIVERED || status == ShipmentStatus.RETURNED) {
            return "COMPLETED";
        }
        if (slaDeadline == null) {
            return "ON_TRACK";
        }
        long remaining = Duration.between(now, slaDeadline).getSeconds();
        if (remaining <= 0) {
            return "OVERDUE";
        }
        if (remaining <= SLA_AT_RISK_SECONDS) {
            return "AT_RISK";
        }
        return "ON_TRACK";
    }

    public static Long computeSlaRemainingSeconds(ShipmentStatus status, Instant slaDeadline, Instant now) {
        if (status == ShipmentStatus.CANCELLED
                || status == ShipmentStatus.DELIVERED
                || status == ShipmentStatus.RETURNED
                || slaDeadline == null) {
            return null;
        }
        return Duration.between(now, slaDeadline).getSeconds();
    }

    public static ShipmentResponse from(Shipment s) {
        return from(s, List.of());
    }

    public static ShipmentResponse from(Shipment s, List<String> allowedActions) {
        Instant now = Instant.now();
        String slaStatus = computeSlaStatus(s.getCurrentStatus(), s.getSlaDeadline(), now);
        Long slaRemaining = computeSlaRemainingSeconds(s.getCurrentStatus(), s.getSlaDeadline(), now);
        return new ShipmentResponse(
                s.getId(),
                s.getTrackingCode(),
                s.getShop().getId(),
                s.getServiceType().getCode(),
                s.getServiceType().getName(),
                s.getCurrentStatus(),
                s.getOriginHub() != null ? s.getOriginHub().getId() : null,
                s.getOriginHub() != null ? s.getOriginHub().getName() : null,
                s.getDestHub() != null ? s.getDestHub().getId() : null,
                s.getDestHub() != null ? s.getDestHub().getName() : null,
                s.getCurrentHub() != null ? s.getCurrentHub().getId() : null,
                s.getCurrentHub() != null ? s.getCurrentHub().getName() : null,
                s.getAssignedPickupShipper() != null ? s.getAssignedPickupShipper().getId() : null,
                s.getSenderName(),
                s.getSenderPhone(),
                AddressResponse.from(s.getPickupAddress()),
                s.getReceiverName(),
                s.getReceiverPhone(),
                AddressResponse.from(s.getDeliveryAddress()),
                s.getActualWeightGram(),
                s.getLengthCm(),
                s.getWidthCm(),
                s.getHeightCm(),
                s.getChargeableWeightGram(),
                s.getDeclaredValue(),
                s.getCodAmount(),
                s.getBaseFee(),
                s.getShippingFee(),
                s.getInsuranceFee(),
                s.getReturnFee(),
                s.getFeePayer(),
                s.getAmountToCollect(),
                s.getDeliveryTimeWindowStart(),
                s.getDeliveryTimeWindowEnd(),
                s.getScheduledDeliveryDate(),
                s.getPickupAttemptCount(),
                s.getAttemptCount(),
                s.getRescueCount(),
                s.getCreatedAt(),
                s.getDeliveredAt(),
                s.getSlaDeadline(),
                slaStatus,
                slaRemaining,
                s.getOnHoldAt(),
                s.getRescueDeadline(),
                now,
                allowedActions != null ? allowedActions : List.of()
        );
    }
}
