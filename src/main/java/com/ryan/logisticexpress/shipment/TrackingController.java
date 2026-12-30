package com.ryan.logisticexpress.shipment;

import com.ryan.logisticexpress.dispatch.service.RouteSimulatorService;
import com.ryan.logisticexpress.dispatch.service.RouteSimulatorService.LiveGpsResponse;
import com.ryan.logisticexpress.security.CustomUserDetails;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/tracking")
@RequiredArgsConstructor
public class TrackingController {

    private final RouteSimulatorService routeSimulatorService;

    @GetMapping("/{trackingCode}/gps")
    public ResponseEntity<LiveGpsResponse> getLiveGps(
            @PathVariable String trackingCode,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(routeSimulatorService.getLiveGpsForShipment(trackingCode, user));
    }
}
