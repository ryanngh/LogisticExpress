package com.ryan.logisticexpress.address.dto;

import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.address.entity.AdministrativeMapping;
import com.ryan.logisticexpress.address.enums.NormalizationStatus;
import com.ryan.logisticexpress.address.enums.Region;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class AddressNormalizationDtos {

    private AddressNormalizationDtos() {
    }

    public record AdministrativeMappingRequest(
            @NotBlank(message = "Legacy province name is required")
            @Size(max = 100)
            String legacyProvinceName,

            @NotBlank(message = "Legacy district name is required")
            @Size(max = 100)
            String legacyDistrictName,

            @NotBlank(message = "Legacy ward name is required")
            @Size(max = 120)
            String legacyWardName,

            String aliasKeywords,

            @NotBlank(message = "New province code is required")
            @Size(max = 20)
            String newProvinceCode,

            @NotBlank(message = "New ward code is required")
            @Size(max = 20)
            String newWardCode
    ) {
    }

    public record AdministrativeMappingResponse(
            UUID id,
            String legacyProvinceName,
            String legacyDistrictName,
            String legacyWardName,
            String aliasKeywords,
            String newProvinceCode,
            String newProvinceName,
            String newWardCode,
            String newWardName
    ) {
        public static AdministrativeMappingResponse from(AdministrativeMapping mapping) {
            return new AdministrativeMappingResponse(
                    mapping.getId(),
                    mapping.getLegacyProvinceName(),
                    mapping.getLegacyDistrictName(),
                    mapping.getLegacyWardName(),
                    mapping.getAliasKeywords(),
                    mapping.getNewProvince() != null ? mapping.getNewProvince().getCode() : null,
                    mapping.getNewProvince() != null ? mapping.getNewProvince().getName() : null,
                    mapping.getNewWard() != null ? mapping.getNewWard().getCode() : null,
                    mapping.getNewWard() != null ? mapping.getNewWard().getName() : null
            );
        }
    }

    public record NormalizeAddressRequest(
            @NotBlank(message = "Raw address text is required")
            @Size(max = 500)
            String rawText,

            @Size(max = 255)
            String streetDetail,

            boolean queueUnverified
    ) {
    }

    public record NormalizationCandidate(
            String provinceCode,
            String provinceName,
            String wardCode,
            String wardName,
            UUID assignedHubId,
            BigDecimal centerLat,
            BigDecimal centerLng,
            BigDecimal matchScore,
            String source
    ) {
    }

    public record NormalizeAddressResponse(
            UUID addressId,
            String rawText,
            String normalizedText,
            String streetDetail,
            String legacyDistrict,
            String legacyWard,
            NormalizationStatus status,
            BigDecimal matchScore,
            boolean ambiguousSplit,
            String provinceCode,
            String provinceName,
            String wardCode,
            String wardName,
            UUID assignedHubId,
            BigDecimal lat,
            BigDecimal lng,
            List<NormalizationCandidate> candidates
    ) {
    }

    public record VerifyQueuedAddressRequest(
            @NotBlank(message = "Province code is required")
            @Size(max = 20)
            String provinceCode,

            @NotBlank(message = "Ward code is required")
            @Size(max = 20)
            String wardCode,

            @Size(max = 255)
            String streetDetail,

            @DecimalMin(value = "-90.0")
            @DecimalMax(value = "90.0")
            BigDecimal lat,

            @DecimalMin(value = "-180.0")
            @DecimalMax(value = "180.0")
            BigDecimal lng,

            boolean createMapping,

            @Size(max = 100)
            String legacyProvinceName
    ) {
    }

    public record QueuedAddressResponse(
            UUID id,
            String rawText,
            String streetDetail,
            String legacyDistrict,
            String legacyWard,
            String provinceCode,
            String provinceName,
            String wardCode,
            String wardName,
            BigDecimal matchScore,
            NormalizationStatus normalizationStatus,
            Instant createdAt,
            Instant updatedAt
    ) {
        public static QueuedAddressResponse from(Address address) {
            return new QueuedAddressResponse(
                    address.getId(),
                    address.getRawText(),
                    address.getStreetDetail(),
                    address.getLegacyDistrict(),
                    address.getLegacyWard(),
                    address.getProvince() != null ? address.getProvince().getCode() : null,
                    address.getProvince() != null ? address.getProvince().getName() : null,
                    address.getWard() != null ? address.getWard().getCode() : null,
                    address.getWard() != null ? address.getWard().getName() : null,
                    address.getMatchScore(),
                    address.getNormalizationStatus(),
                    address.getCreatedAt(),
                    address.getUpdatedAt()
            );
        }
    }

    public record CreateProvinceRequest(
            @NotBlank(message = "Province code is required")
            @Size(max = 20)
            String code,

            @NotBlank(message = "Province name is required")
            @Size(max = 100)
            String name,

            @NotNull(message = "Region is required")
            Region region
    ) {
    }

    public record CreateWardRequest(
            @NotBlank(message = "Province code is required")
            @Size(max = 20)
            String provinceCode,

            @NotBlank(message = "Ward code is required")
            @Size(max = 20)
            String code,

            @NotBlank(message = "Ward name is required")
            @Size(max = 120)
            String name,

            @DecimalMin(value = "-90.0")
            @DecimalMax(value = "90.0")
            BigDecimal centerLat,

            @DecimalMin(value = "-180.0")
            @DecimalMax(value = "180.0")
            BigDecimal centerLng,

            UUID assignedHubId
    ) {
    }

    public record UpdateProvinceRequest(
            @NotBlank(message = "Province name is required")
            @Size(max = 100)
            String name,

            @NotNull(message = "Region is required")
            Region region
    ) {
    }

    public record UpdateWardRequest(
            @NotBlank(message = "Province code is required")
            @Size(max = 20)
            String provinceCode,

            @NotBlank(message = "Ward name is required")
            @Size(max = 120)
            String name,

            @DecimalMin(value = "-90.0")
            @DecimalMax(value = "90.0")
            BigDecimal centerLat,

            @DecimalMin(value = "-180.0")
            @DecimalMax(value = "180.0")
            BigDecimal centerLng,

            UUID assignedHubId
    ) {
    }

    public record UpdateAddressCoordinatesRequest(
            @NotNull(message = "Latitude is required")
            @DecimalMin(value = "-90.0", message = "Latitude must be >= -90")
            @DecimalMax(value = "90.0", message = "Latitude must be <= 90")
            BigDecimal lat,

            @NotNull(message = "Longitude is required")
            @DecimalMin(value = "-180.0", message = "Longitude must be >= -180")
            @DecimalMax(value = "180.0", message = "Longitude must be <= 180")
            BigDecimal lng
    ) {
    }

    public record RegeocodeAddressResponse(
            AddressResponse address,
            boolean geocoded,
            String provider,
            boolean isWardFallback
    ) {
    }
}
