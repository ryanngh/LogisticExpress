package com.ryan.logisticexpress.dispatch;

import com.ryan.logisticexpress.dispatch.dto.DispatchDtos.*;
import com.ryan.logisticexpress.dispatch.dto.VrptwDtos.*;
import com.ryan.logisticexpress.dispatch.enums.RouteStatus;
import com.ryan.logisticexpress.dispatch.service.DispatchService;
import com.ryan.logisticexpress.dispatch.service.RouteSimulatorService;
import com.ryan.logisticexpress.dispatch.service.RouteSimulatorService.SimulationStatusResponse;
import com.ryan.logisticexpress.dispatch.service.VrptwSolverService;
import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.shipment.dto.ShipmentResponse;
import com.ryan.logisticexpress.shipment.dto.ShopActionDtos.*;
import com.ryan.logisticexpress.shipment.service.ShipmentRescueService;
import com.ryan.logisticexpress.shipment.service.ShipmentService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/ops/dispatch")
@RequiredArgsConstructor
public class DispatchController {

    private final DispatchService dispatchService;
    private final VrptwSolverService vrptwSolverService;
    private final RouteSimulatorService routeSimulatorService;
    private final ShipmentService shipmentService;
    private final ShipmentRescueService shipmentRescueService;

    @PostMapping("/routes")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<DispatchRouteResponse> assignManualRoute(
            @Valid @RequestBody AssignRouteRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(dispatchService.assignManualRoute(request, user.getId()));
    }

    @GetMapping("/shippers/load")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<List<ShipperDispatchLoadResponse>> listShipperDispatchLoads(
            @RequestParam(required = false) UUID hubId,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate routeDate,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(dispatchService.listShipperDispatchLoads(hubId, routeDate, user.getId()));
    }

    @GetMapping("/routes")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<List<DispatchRouteResponse>> listRoutes(
            @RequestParam(required = false) UUID hubId,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate routeDate,
            @RequestParam(required = false) RouteStatus status,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(dispatchService.listRoutesForOps(hubId, routeDate, status, user.getId()));
    }

    @GetMapping("/routes/{id}")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<DispatchRouteResponse> getRoute(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(dispatchService.getRouteForOps(id, user.getId()));
    }

    @PostMapping("/routes/{id}/start")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<DispatchRouteResponse> startPlannedRoute(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(dispatchService.startPlannedRoute(id, user.getId()));
    }

    @PostMapping("/routes/{id}/cancel")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<DispatchRouteResponse> cancelPlannedRoute(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(dispatchService.cancelPlannedRoute(id, user.getId()));
    }

    @PostMapping("/routes/{id}/simulate/start")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<SimulationStatusResponse> startRouteSimulation(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(routeSimulatorService.startRouteSimulation(id, user.getId()));
    }

    @PostMapping("/routes/{id}/simulate/stop")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<SimulationStatusResponse> stopRouteSimulation(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(routeSimulatorService.stopRouteSimulation(id, user.getId()));
    }

    @GetMapping("/clusters")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<List<WardClusterDto>> getWardClusters(
            @RequestParam(required = false) UUID hubId,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(vrptwSolverService.clusterPendingShipmentsByWard(hubId, user.getId()));
    }

    @GetMapping("/vrptw-preview")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<VrptwPreviewResponse> getVrptwPreview(
            @RequestParam(required = false) UUID hubId,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(vrptwSolverService.getPreview(hubId, user.getId()));
    }

    @PostMapping("/optimize")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<OptimizationBatchResponse> optimizeRoutes(
            @RequestBody(required = false) OptimizeDispatchRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(vrptwSolverService.optimizeRoutes(request, user.getId()));
    }

    @GetMapping("/batches")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<List<OptimizationBatchResponse>> listBatches(
            @RequestParam(required = false) UUID hubId,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate routeDate,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(vrptwSolverService.listBatches(hubId, routeDate, user.getId()));
    }

    @GetMapping("/batches/{batchId}")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<OptimizationBatchResponse> getBatch(
            @PathVariable UUID batchId,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(vrptwSolverService.getBatch(batchId, user.getId()));
    }

    @PostMapping("/shift-close")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<ShiftCloseResponse> closeShift(
            @Valid @RequestBody CloseShiftRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(dispatchService.closeShift(request, user.getId()));
    }

    @PostMapping("/shipments/{id}/return/initiate")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<ShipmentResponse> initiateReturn(
            @PathVariable UUID id,
            @RequestBody(required = false) ReturnInitiateRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        String reason = request != null ? request.reason() : null;
        return ResponseEntity.ok(shipmentService.initiateReturn(id, reason, user.getId()));
    }

    @PostMapping("/shipments/{id}/rescue")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<ShipmentResponse> rescueShipmentByOps(
            @PathVariable UUID id,
            @Valid @RequestBody RescueShipmentRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(shipmentRescueService.rescueShipment(id, request, user.getId(), true));
    }

    @PostMapping("/shipments/{id}/return/transit")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<ShipmentResponse> advanceReturnTransit(
            @PathVariable UUID id,
            @RequestBody(required = false) ReturnTransitRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(shipmentService.advanceReturnTransit(id, request, user.getId()));
    }

    @PostMapping("/shipments/{id}/return/complete")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<ShipmentResponse> completeReturnAtHub(
            @PathVariable UUID id,
            @RequestBody(required = false) CompleteReturnRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(shipmentService.completeReturn(id, request, user.getId()));
    }
}
