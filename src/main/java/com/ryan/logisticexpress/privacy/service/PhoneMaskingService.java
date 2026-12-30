package com.ryan.logisticexpress.privacy.service;

import com.ryan.logisticexpress.address.dto.AddressResponse;
import com.ryan.logisticexpress.shipment.dto.ShipmentResponse;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.util.UUID;

@Service
public class PhoneMaskingService {

    private final PrivacyAuditService privacyAuditService;

    public PhoneMaskingService() {
        this(null);
    }

    @Autowired
    public PhoneMaskingService(@Autowired(required = false) PrivacyAuditService privacyAuditService) {
        this.privacyAuditService = privacyAuditService;
    }

    public static String normalizePhone(String phone) {
        if (phone == null || phone.isBlank()) {
            return null;
        }
        String compact = phone.trim().replaceAll("[\\s.\\-()]+", "");
        if (compact.startsWith("+84")) {
            return "0" + compact.substring(3);
        }
        if (compact.startsWith("84") && compact.length() == 11) {
            return "0" + compact.substring(2);
        }
        return compact;
    }

    public String maskPhone(String phone) {
        if (phone == null || phone.isBlank()) {
            return phone;
        }
        String clean = phone.trim();
        if (clean.length() <= 6) {
            return "*".repeat(clean.length());
        }
        return clean.substring(0, 3) + "****" + clean.substring(clean.length() - 3);
    }

    public String maskName(String name) {
        if (name == null || name.isBlank()) {
            return name;
        }
        String[] words = name.trim().split("\\s+");
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < words.length; i++) {
            if (i > 0) {
                sb.append(' ');
            }
            String w = words[i];
            int cpCount = w.codePointCount(0, w.length());
            if (cpCount <= 1) {
                sb.append('*');
            } else {
                int firstEnd = w.offsetByCodePoints(0, 1);
                sb.append(w, 0, firstEnd).append("***");
            }
        }
        return sb.toString();
    }

    public AddressResponse maskAddress(AddressResponse address) {
        if (address == null) {
            return null;
        }
        return new AddressResponse(
                address.id(),
                null,
                null,
                address.provinceCode(),
                address.provinceName(),
                address.wardCode(),
                address.wardName(),
                null,
                null,
                address.normalizationStatus()
        );
    }

    public boolean canShipperViewSenderPii(Shipment shipment, UUID shipperUserId) {
        if (shipment == null || shipperUserId == null) {
            return false;
        }
        ShipmentStatus status = shipment.getCurrentStatus();
        if (status == ShipmentStatus.PICKUP_ASSIGNED) {
            return shipment.getAssignedPickupShipper() != null
                    && shipperUserId.equals(shipment.getAssignedPickupShipper().getId());
        }
        if (status == ShipmentStatus.IN_RETURN_TRANSIT) {
            return shipment.getAssignedDeliveryShipper() != null
                    && shipperUserId.equals(shipment.getAssignedDeliveryShipper().getId());
        }
        return false;
    }

    public boolean canShipperViewReceiverPii(Shipment shipment, UUID shipperUserId) {
        if (shipment == null || shipperUserId == null) {
            return false;
        }
        return shipment.getCurrentStatus() == ShipmentStatus.OUT_FOR_DELIVERY
                && shipment.getAssignedDeliveryShipper() != null
                && shipperUserId.equals(shipment.getAssignedDeliveryShipper().getId());
    }

    public ShipmentResponse maskForShipper(Shipment shipment, UUID shipperUserId) {
        String statusName = shipment != null && shipment.getCurrentStatus() != null
                ? shipment.getCurrentStatus().name()
                : "UNKNOWN";
        return maskForShipper(shipment, shipperUserId, "SHIPPER_VIEW_" + statusName);
    }

    public ShipmentResponse maskForShipper(Shipment shipment, UUID shipperUserId, String purpose) {
        ShipmentResponse raw = ShipmentResponse.from(shipment);
        boolean showSender = canShipperViewSenderPii(shipment, shipperUserId);
        boolean showReceiver = canShipperViewReceiverPii(shipment, shipperUserId);
        if (privacyAuditService != null && (showSender || showReceiver)) {
            privacyAuditService.recordFullPiiReveal(
                    shipperUserId,
                    shipment.getId(),
                    showSender,
                    showReceiver,
                    purpose,
                    null
            );
        }
        return new ShipmentResponse(
                raw.id(),
                raw.trackingCode(),
                raw.shopId(),
                raw.serviceTypeCode(),
                raw.serviceTypeName(),
                raw.currentStatus(),
                raw.originHubId(),
                raw.originHubName(),
                raw.destHubId(),
                raw.destHubName(),
                raw.currentHubId(),
                raw.currentHubName(),
                raw.assignedPickupShipperId(),
                showSender ? raw.senderName() : maskName(raw.senderName()),
                showSender ? raw.senderPhone() : maskPhone(raw.senderPhone()),
                showSender ? raw.pickupAddress() : maskAddress(raw.pickupAddress()),
                showReceiver ? raw.receiverName() : maskName(raw.receiverName()),
                showReceiver ? raw.receiverPhone() : maskPhone(raw.receiverPhone()),
                showReceiver ? raw.deliveryAddress() : maskAddress(raw.deliveryAddress()),
                raw.actualWeightGram(),
                raw.lengthCm(),
                raw.widthCm(),
                raw.heightCm(),
                raw.chargeableWeightGram(),
                raw.declaredValue(),
                raw.codAmount(),
                raw.baseFee(),
                raw.shippingFee(),
                raw.insuranceFee(),
                raw.returnFee(),
                raw.feePayer(),
                raw.amountToCollect(),
                raw.deliveryTimeWindowStart(),
                raw.deliveryTimeWindowEnd(),
                raw.scheduledDeliveryDate(),
                raw.pickupAttemptCount(),
                raw.attemptCount(),
                raw.rescueCount(),
                raw.createdAt(),
                raw.deliveredAt(),
                raw.slaDeadline(),
                raw.slaStatus(),
                raw.slaRemainingSeconds(),
                raw.onHoldAt(),
                raw.rescueDeadline(),
                raw.serverTime(),
                raw.allowedActions()
        );
    }
}
