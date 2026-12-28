package com.ryan.logisticexpress.shipment.dto;

import com.ryan.logisticexpress.address.dto.CreateVerifiedAddressRequest;
import com.ryan.logisticexpress.config.ShipmentLimitsProperties;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

public record CreateShipmentRequest(
        @Size(max = 100, message = "Idempotency key must not exceed 100 characters")
        String idempotencyKey,

        @NotBlank(message = "Service type code is required")
        @Size(max = 30, message = "Service type code must not exceed 30 characters")
        String serviceTypeCode,

        @NotBlank(message = "Sender name is required")
        @Size(max = 150, message = "Sender name must not exceed 150 characters")
        String senderName,

        @NotBlank(message = "Sender phone is required")
        @Size(max = 20, message = "Sender phone must not exceed 20 characters")
        @Pattern(regexp = ShipmentLimitsProperties.VN_PHONE_REGEX, message = "Số điện thoại người gửi không hợp lệ")
        String senderPhone,

        UUID pickupAddressId,
        @Valid CreateVerifiedAddressRequest pickupAddress,

        @NotBlank(message = "Receiver name is required")
        @Size(max = 150, message = "Receiver name must not exceed 150 characters")
        String receiverName,

        @NotBlank(message = "Receiver phone is required")
        @Size(max = 20, message = "Receiver phone must not exceed 20 characters")
        @Pattern(regexp = ShipmentLimitsProperties.VN_PHONE_REGEX, message = "Số điện thoại người nhận không hợp lệ")
        String receiverPhone,

        UUID deliveryAddressId,
        @Valid CreateVerifiedAddressRequest deliveryAddress,

        @NotNull(message = "Actual weight is required")
        @Min(value = 1, message = "Weight must be at least 1 gram")
        Integer actualWeightGram,

        @Min(value = 1, message = "Length must be >= 1 cm")
        Integer lengthCm,

        @Min(value = 1, message = "Width must be >= 1 cm")
        Integer widthCm,

        @Min(value = 1, message = "Height must be >= 1 cm")
        Integer heightCm,

        @DecimalMin(value = "0.0", message = "Declared value must be >= 0")
        BigDecimal declaredValue,

        @DecimalMin(value = "0.0", message = "COD amount must be >= 0")
        BigDecimal codAmount,

        @NotNull(message = "Fee payer is required")
        FeePayer feePayer,

        @Min(value = 0, message = "Time window start must be >= 0")
        @Max(value = 1439, message = "Time window start must be <= 1439")
        Integer deliveryTimeWindowStart,

        @Min(value = 0, message = "Time window end must be >= 0")
        @Max(value = 1439, message = "Time window end must be <= 1439")
        Integer deliveryTimeWindowEnd,

        LocalDate scheduledDeliveryDate
) {}
