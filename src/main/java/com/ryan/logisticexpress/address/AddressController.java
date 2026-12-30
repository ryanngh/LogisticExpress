package com.ryan.logisticexpress.address;

import com.ryan.logisticexpress.address.dto.AddressNormalizationDtos.*;
import com.ryan.logisticexpress.address.dto.AddressResponse;
import com.ryan.logisticexpress.address.dto.ProvinceResponse;
import com.ryan.logisticexpress.address.dto.WardResponse;
import com.ryan.logisticexpress.address.service.AddressNormalizerService;
import com.ryan.logisticexpress.address.service.AddressService;
import com.ryan.logisticexpress.hub.service.HubOperationService;
import com.ryan.logisticexpress.security.CustomUserDetails;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.web.PageableDefault;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
public class AddressController {

    private final AddressService addressService;
    private final AddressNormalizerService addressNormalizerService;
    private final HubOperationService hubOperationService;

    @GetMapping({"/api/public/provinces", "/api/address/provinces"})
    public ResponseEntity<List<ProvinceResponse>> listProvinces() {
        return ResponseEntity.ok(addressService.listProvinces());
    }

    @GetMapping({"/api/public/provinces/{provinceCode}/wards", "/api/address/provinces/{provinceCode}/wards"})
    public ResponseEntity<List<WardResponse>> listWardsByProvince(
            @PathVariable String provinceCode
    ) {
        return ResponseEntity.ok(addressService.listWardsByProvince(provinceCode));
    }

    @PostMapping("/api/address/normalize")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<NormalizeAddressResponse> normalizeAddress(
            @Valid @RequestBody NormalizeAddressRequest request
    ) {
        return ResponseEntity.ok(addressNormalizerService.normalize(request));
    }

    @PostMapping("/api/address/normalize-and-save")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<NormalizeAddressResponse> normalizeAndSaveAddress(
            @Valid @RequestBody NormalizeAddressRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(addressNormalizerService.normalizeAndPersist(request, user.getId()));
    }

    @PostMapping("/api/ops/addresses/provinces")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<ProvinceResponse> createProvince(@Valid @RequestBody CreateProvinceRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(addressService.createProvince(request));
    }

    @PutMapping("/api/ops/addresses/provinces/{code}")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<ProvinceResponse> updateProvince(
            @PathVariable String code,
            @Valid @RequestBody UpdateProvinceRequest request
    ) {
        return ResponseEntity.ok(addressService.updateProvince(code, request));
    }

    @PostMapping("/api/ops/addresses/wards")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<WardResponse> createWard(@Valid @RequestBody CreateWardRequest request) {
        if (request.assignedHubId() != null) {
            hubOperationService.assertLocalHubAssignableForWard(request.assignedHubId());
        }
        return ResponseEntity.status(HttpStatus.CREATED).body(addressService.createWard(request));
    }

    @PutMapping("/api/ops/addresses/wards/{code}")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<WardResponse> updateWard(
            @PathVariable String code,
            @Valid @RequestBody UpdateWardRequest request
    ) {
        if (request.assignedHubId() != null) {
            hubOperationService.assertLocalHubAssignableForWard(request.assignedHubId());
        }
        return ResponseEntity.ok(addressService.updateWard(code, request));
    }

    @PostMapping("/api/ops/addresses/import-csv")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Map<String, Integer>> importCsv(
            @RequestParam("file") MultipartFile file,
            @RequestParam(value = "entityType", defaultValue = "WARD") String entityType,
            @RequestParam(value = "upsert", defaultValue = "true") boolean upsert
    ) {
        return ResponseEntity.ok(addressService.importCsv(file, entityType, upsert));
    }

    @GetMapping("/api/ops/addresses/mappings")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Page<AdministrativeMappingResponse>> listMappings(
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String provinceCode,
            @RequestParam(required = false) String wardCode,
            @PageableDefault(size = 20, sort = "legacyProvinceName", direction = Sort.Direction.ASC) Pageable pageable
    ) {
        return ResponseEntity.ok(addressNormalizerService.listMappings(keyword, provinceCode, wardCode, pageable));
    }

    @PostMapping("/api/ops/addresses/mappings")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<AdministrativeMappingResponse> createMapping(
            @Valid @RequestBody AdministrativeMappingRequest request
    ) {
        return ResponseEntity.status(HttpStatus.CREATED).body(addressNormalizerService.createMapping(request));
    }

    @PutMapping("/api/ops/addresses/mappings/{id}")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<AdministrativeMappingResponse> updateMapping(
            @PathVariable UUID id,
            @Valid @RequestBody AdministrativeMappingRequest request
    ) {
        return ResponseEntity.ok(addressNormalizerService.updateMapping(id, request));
    }

    @DeleteMapping("/api/ops/addresses/mappings/{id}")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Void> deleteMapping(@PathVariable UUID id) {
        addressNormalizerService.deleteMapping(id);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/api/ops/addresses/review-queue")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Page<QueuedAddressResponse>> listManualReviewQueue(
            @PageableDefault(size = 20, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable
    ) {
        return ResponseEntity.ok(addressNormalizerService.listManualReviewQueue(pageable));
    }

    @GetMapping("/api/ops/addresses/review-queue/count")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Map<String, Long>> countManualReviewQueue() {
        return ResponseEntity.ok(Map.of("count", addressNormalizerService.countManualReviewQueue()));
    }

    @PostMapping("/api/ops/addresses/review-queue/{id}/verify")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<AddressResponse> verifyQueuedAddress(
            @PathVariable UUID id,
            @Valid @RequestBody VerifyQueuedAddressRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(addressNormalizerService.verifyQueuedAddress(id, request, user.getId()));
    }

    @PatchMapping("/api/ops/addresses/{id}/coordinates")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<AddressResponse> updateAddressCoordinates(
            @PathVariable UUID id,
            @Valid @RequestBody UpdateAddressCoordinatesRequest request
    ) {
        return ResponseEntity.ok(addressService.updateAddressCoordinates(id, request.lat(), request.lng()));
    }

    @PostMapping("/api/ops/addresses/{id}/regeocode")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<RegeocodeAddressResponse> regeocodeAddress(@PathVariable UUID id) {
        return ResponseEntity.ok(addressService.regeocodeAddress(id));
    }

    @PostMapping("/api/ops/addresses/regeocode-stale")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public ResponseEntity<Map<String, Integer>> regeocodeStaleAddresses() {
        return ResponseEntity.ok(addressService.regeocodeAllStaleAddresses(50));
    }
}
