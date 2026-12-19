package com.ryan.logisticexpress.shipment.dto;

import java.util.List;

public record ShipmentDetailResponse(
        ShipmentResponse shipment,
        List<TrackingEventResponse> events,
        String barcodeBase64,
        String qrCodeBase64,
        String podImageUrl,
        String podReceiverSignature
) {
    public ShipmentDetailResponse(
            ShipmentResponse shipment,
            List<TrackingEventResponse> events,
            String barcodeBase64,
            String qrCodeBase64
    ) {
        this(shipment, events, barcodeBase64, qrCodeBase64, null, null);
    }

    public ShipmentDetailResponse(
            ShipmentResponse shipment,
            List<TrackingEventResponse> events,
            String barcodeBase64,
            String qrCodeBase64,
            String podImageUrl
    ) {
        this(shipment, events, barcodeBase64, qrCodeBase64, podImageUrl, null);
    }
}
