package com.ryan.logisticexpress.shipment.dto;

import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

public final class ShopActionDtos {

    private ShopActionDtos() {
    }

    public enum ShopActionType {
        REDELIVER,
        RETURN,
        ADJUST_COD
    }

    public record ShopShipmentActionRequest(
            @NotNull(message = "Action type is required")
            ShopActionType actionType,
            @DecimalMin(value = "0.00", message = "COD amount cannot be negative")
            BigDecimal newCodAmount,
            String reason
    ) {
    }

    public enum RescueActionType {
        REDELIVER_FINAL,
        CONFIRM_RETURN
    }

    public record RescueShipmentRequest(
            @NotNull(message = "Rescue action type is required")
            RescueActionType actionType,
            UUID newDeliveryAddressId,
            @DecimalMin(value = "0.00", message = "COD amount cannot be negative")
            BigDecimal newCodAmount,
            String reason
    ) {
    }

    public record ReturnInitiateRequest(
            String reason
    ) {
    }

    public record ReturnTransitRequest(
            UUID hubId,
            UUID shipperId,
            String note
    ) {
    }

    public record CompleteReturnRequest(
            String note,
            BigDecimal lat,
            BigDecimal lng
    ) {
    }

    public record RescheduleDeliveryRequest(
            @NotNull(message = "Delivery time window start is required")
            @Min(value = 0, message = "Time window start must be >= 0")
            @Max(value = 1439, message = "Time window start must be <= 1439")
            Integer deliveryTimeWindowStart,
            @NotNull(message = "Delivery time window end is required")
            @Min(value = 0, message = "Time window end must be >= 0")
            @Max(value = 1439, message = "Time window end must be <= 1439")
            Integer deliveryTimeWindowEnd,
            LocalDate scheduledDeliveryDate,
            String note
    ) {
    }
}
