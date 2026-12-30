package com.ryan.logisticexpress.shipment;

import com.ryan.logisticexpress.dispatch.service.DispatchService;
import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.shipment.dto.*;
import com.ryan.logisticexpress.shipment.dto.PickupIntakeDtos.*;
import com.ryan.logisticexpress.shipment.dto.ShopActionDtos.*;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.service.ShipmentRescueService;
import com.ryan.logisticexpress.shipment.service.ShipmentService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Lazy;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.web.PageableDefault;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
public class ShipmentController {

    private final ShipmentService shipmentService;
    private final ShipmentRescueService shipmentRescueService;
    @Autowired(required = false)
    @Lazy
    private DispatchService dispatchService;

    @PostMapping("/api/shop/shipments")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<ShipmentResponse> createShipment(
            @Valid @RequestBody CreateShipmentRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        ShipmentResponse response = shipmentService.createShipment(request, user.getId());
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @GetMapping("/api/shop/shipments")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<Page<ShipmentResponse>> getMyShipments(
            @RequestParam(required = false) ShipmentStatus status,
            @RequestParam(required = false) String trackingCode,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @PageableDefault(size = 20, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        Page<ShipmentResponse> page = shipmentService.searchShipments(user.getId(), status, trackingCode, fromDate, toDate, pageable);
        return ResponseEntity.ok(page);
    }

    @GetMapping("/api/shop/shipments/incoming")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<Page<ShipmentResponse>> getIncomingShipments(
            @RequestParam(required = false) ShipmentStatus status,
            @RequestParam(required = false) String trackingCode,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @PageableDefault(size = 20, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        Page<ShipmentResponse> page = shipmentService.searchIncomingShipments(user.getId(), status, trackingCode, fromDate, toDate, pageable);
        return ResponseEntity.ok(page);
    }

    @GetMapping("/api/shop/shipments/{id}")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<ShipmentResponse> getShipmentById(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(shipmentService.getShipmentById(id, user.getId(), false));
    }

    @GetMapping("/api/shop/shipments/code/{trackingCode}")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<ShipmentDetailResponse> getShipmentDetail(
            @PathVariable String trackingCode,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        ShipmentDetailResponse detail = shipmentService.getShipmentDetail(trackingCode, user.getId(), false);
        boolean delivered = dispatchService != null && detail.shipment().currentStatus() == ShipmentStatus.DELIVERED;
        String podUrl = delivered ? dispatchService.findDeliveredPodImageUrl(detail.shipment().id()) : null;
        String podSig = delivered ? dispatchService.findDeliveredPodReceiverSignature(detail.shipment().id()) : null;
        if (podUrl == null && podSig == null) {
            return ResponseEntity.ok(detail);
        }
        return ResponseEntity.ok(new ShipmentDetailResponse(
                detail.shipment(),
                detail.events(),
                detail.barcodeBase64(),
                detail.qrCodeBase64(),
                podUrl,
                podSig
        ));
    }

    @PutMapping("/api/shop/shipments/{id}")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<ShipmentResponse> updateShipment(
            @PathVariable UUID id,
            @Valid @RequestBody UpdateShipmentRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(shipmentService.updateShipment(id, request, user.getId(), false));
    }

    @PostMapping("/api/shop/shipments/{id}/cancel")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<ShipmentResponse> cancelShipment(
            @PathVariable UUID id,
            @RequestBody(required = false) Map<String, String> body,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        String reason = (body != null && body.containsKey("reason")) ? body.get("reason") : "Cancelled by sender";
        return ResponseEntity.ok(shipmentService.cancelShipment(id, reason, user.getId(), false));
    }

    @PostMapping("/api/shop/shipments/{id}/requests")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<ShipmentResponse> handleShopAction(
            @PathVariable UUID id,
            @Valid @RequestBody ShopShipmentActionRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(shipmentService.handleShopAction(id, request, user.getId()));
    }

    @PostMapping("/api/shop/shipments/{id}/rescue")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<ShipmentResponse> rescueShipmentByShop(
            @PathVariable UUID id,
            @Valid @RequestBody RescueShipmentRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(shipmentRescueService.rescueShipment(id, request, user.getId(), false));
    }

    @PostMapping("/api/shop/shipments/{id}/reschedule")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<ShipmentResponse> rescheduleDelivery(
            @PathVariable UUID id,
            @Valid @RequestBody RescheduleDeliveryRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(shipmentService.rescheduleDelivery(id, request, user.getId()));
    }

    @GetMapping("/api/ops/shipments/code/{trackingCode}")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER', 'ACCOUNTANT')")
    public ResponseEntity<ShipmentDetailResponse> getOpsShipmentDetailByCode(
            @PathVariable String trackingCode,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(shipmentService.getShipmentDetail(trackingCode, user.getId(), true));
    }

    @GetMapping("/api/ops/shipments")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER', 'ACCOUNTANT')")
    public ResponseEntity<Page<ShipmentResponse>> searchOpsShipments(
            @RequestParam(required = false) UUID hubId,
            @RequestParam(required = false) UUID shopId,
            @RequestParam(required = false) ShipmentStatus status,
            @RequestParam(required = false) String slaStatus,
            @RequestParam(required = false) String trackingCode,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @PageableDefault(size = 20, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        UUID actorId = user != null ? user.getId() : null;
        Page<ShipmentResponse> page = shipmentService.searchOpsShipments(
                actorId, hubId, shopId, status, slaStatus, trackingCode, fromDate, toDate, pageable
        );
        return ResponseEntity.ok(page);
    }

    @PostMapping("/api/ops/shipments/{id}/assign-pickup")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<ShipmentResponse> assignPickupShipper(
            @PathVariable UUID id,
            @Valid @RequestBody AssignPickupRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(shipmentService.assignPickupShipper(id, request, user.getId()));
    }

    @PostMapping("/api/shipper/shipments/{id}/pickup")
    @PreAuthorize("hasRole('SHIPPER')")
    public ResponseEntity<ShipmentResponse> recordPickupResult(
            @PathVariable UUID id,
            @Valid @RequestBody PickupResultRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(shipmentService.recordPickupResult(id, request, user.getId()));
    }

    @PostMapping("/api/ops/shipments/intake")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<ShipmentResponse> intakeAtOriginHub(
            @Valid @RequestBody IntakeShipmentRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(shipmentService.intakeAtOriginHub(request, user.getId()));
    }

    @PostMapping("/api/ops/shipments/{id}/reweigh")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<ReweighShipmentResponse> reweighAtHub(
            @PathVariable UUID id,
            @Valid @RequestBody ReweighShipmentRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(shipmentService.reweighAtHub(id, request, user.getId()));
    }
}
