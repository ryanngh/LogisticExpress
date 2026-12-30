package com.ryan.logisticexpress.pricing;

import com.ryan.logisticexpress.pricing.dto.*;
import com.ryan.logisticexpress.pricing.enums.ZoneType;
import com.ryan.logisticexpress.pricing.service.PricingEngineService;
import com.ryan.logisticexpress.shipment.enums.FailureReasonCode;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
public class PricingController {

    private final PricingEngineService pricingEngineService;

    @GetMapping({"/api/public/service-types", "/api/ops/service-types"})
    public ResponseEntity<List<ServiceTypeResponse>> listServiceTypes() {
        return ResponseEntity.ok(pricingEngineService.listServiceTypes());
    }

    @PostMapping("/api/public/quote")
    public ResponseEntity<QuoteResponse> calculateQuote(@Valid @RequestBody QuoteRequest request) {
        return ResponseEntity.ok(pricingEngineService.calculateQuote(request));
    }

    @GetMapping("/api/public/rate-cards")
    public ResponseEntity<List<RateCardResponse>> listPublicActiveRateCards(
            @RequestParam(required = false) UUID serviceTypeId,
            @RequestParam(required = false) ZoneType zoneType
    ) {
        return ResponseEntity.ok(pricingEngineService.listRateCards(serviceTypeId, zoneType, true));
    }

    @GetMapping("/api/ops/rate-cards")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public ResponseEntity<List<RateCardResponse>> listRateCards(
            @RequestParam(required = false) UUID serviceTypeId,
            @RequestParam(required = false) ZoneType zoneType,
            @RequestParam(required = false) Boolean activeOnly
    ) {
        return ResponseEntity.ok(pricingEngineService.listRateCards(serviceTypeId, zoneType, activeOnly));
    }

    @PostMapping("/api/ops/rate-cards")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<RateCardResponse> createRateCard(@Valid @RequestBody CreateRateCardRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(pricingEngineService.createRateCard(request));
    }

    @PostMapping("/api/ops/rate-cards/{id}/activate")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<RateCardResponse> activateRateCard(@PathVariable UUID id) {
        return ResponseEntity.ok(pricingEngineService.activateRateCard(id));
    }

    @PostMapping("/api/ops/rate-cards/{id}/deactivate")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<RateCardResponse> deactivateRateCard(@PathVariable UUID id) {
        return ResponseEntity.ok(pricingEngineService.deactivateRateCard(id));
    }

    @PostMapping("/api/ops/service-types")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<ServiceTypeResponse> createServiceType(@Valid @RequestBody ServiceTypeRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(pricingEngineService.createServiceType(request));
    }

    @PutMapping("/api/ops/service-types/{id}")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<ServiceTypeResponse> updateServiceType(
            @PathVariable UUID id,
            @Valid @RequestBody ServiceTypeRequest request
    ) {
        return ResponseEntity.ok(pricingEngineService.updateServiceType(id, request));
    }

    @GetMapping({"/api/public/failure-reasons", "/api/ops/failure-reasons"})
    public ResponseEntity<List<FailureReasonCode>> listFailureReasons() {
        return ResponseEntity.ok(Arrays.asList(FailureReasonCode.values()));
    }
}
