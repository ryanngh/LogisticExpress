package com.ryan.logisticexpress.address.service;

import com.ryan.logisticexpress.address.dto.AddressNormalizationDtos.CreateProvinceRequest;
import com.ryan.logisticexpress.address.dto.AddressNormalizationDtos.CreateWardRequest;
import com.ryan.logisticexpress.address.dto.AddressNormalizationDtos.UpdateProvinceRequest;
import com.ryan.logisticexpress.address.dto.AddressNormalizationDtos.UpdateWardRequest;
import com.ryan.logisticexpress.address.dto.AddressResponse;
import com.ryan.logisticexpress.address.dto.CreateVerifiedAddressRequest;
import com.ryan.logisticexpress.address.dto.ProvinceResponse;
import com.ryan.logisticexpress.address.dto.WardResponse;
import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.address.entity.Province;
import com.ryan.logisticexpress.address.entity.Ward;
import com.ryan.logisticexpress.address.enums.NormalizationStatus;
import com.ryan.logisticexpress.address.enums.Region;
import com.ryan.logisticexpress.address.repository.AddressRepository;
import com.ryan.logisticexpress.address.repository.ProvinceRepository;
import com.ryan.logisticexpress.address.repository.WardRepository;
import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ConflictException;
import com.ryan.logisticexpress.common.exception.ResourceNotFoundException;
import lombok.RequiredArgsConstructor;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class AddressService {

    public static final String CACHE_PROVINCES = "address:provinces";
    public static final String CACHE_WARDS_BY_PROVINCE = "address:wards:province";

    private final ProvinceRepository provinceRepository;
    private final WardRepository wardRepository;
    private final AddressRepository addressRepository;

    @Cacheable(value = CACHE_PROVINCES, key = "'active'")
    @Transactional(readOnly = true)
    public List<ProvinceResponse> listProvinces() {
        return provinceRepository.findAllByOrderByCodeAsc().stream()
                .filter(p -> !Boolean.FALSE.equals(p.getIsActive()))
                .map(ProvinceResponse::from)
                .toList();
    }

    @Transactional(readOnly = true)
    public ProvinceResponse getProvinceResponse(String code) {
        if (code == null || code.isBlank()) {
            throw new BadRequestException("INVALID_PROVINCE", "Province code cannot be blank");
        }
        return provinceRepository.findById(code.trim())
                .map(ProvinceResponse::from)
                .orElseThrow(() -> new ResourceNotFoundException("PROVINCE_NOT_FOUND", "Province not found: " + code));
    }

    @Cacheable(value = CACHE_WARDS_BY_PROVINCE, key = "#provinceCode")
    @Transactional(readOnly = true)
    public List<WardResponse> listWardsByProvince(String provinceCode) {
        if (provinceCode == null || provinceCode.isBlank()) {
            throw new BadRequestException("INVALID_PROVINCE", "Province code cannot be blank");
        }
        String code = provinceCode.trim();
        if (!provinceRepository.existsById(code)) {
            throw new ResourceNotFoundException("PROVINCE_NOT_FOUND", "Province not found: " + code);
        }
        return wardRepository.findByProvince_CodeOrderByCodeAsc(code).stream()
                .map(WardResponse::from)
                .toList();
    }

    @CacheEvict(value = CACHE_WARDS_BY_PROVINCE, allEntries = true)
    @Transactional
    public List<WardResponse> assignHubToWards(UUID hubId, List<String> wardCodes) {
        if (wardCodes == null || wardCodes.isEmpty()) {
            return List.of();
        }
        List<String> normalizedCodes = wardCodes.stream()
                .filter(c -> c != null && !c.isBlank())
                .map(String::trim)
                .distinct()
                .toList();
        List<Ward> wards = wardRepository.findAllById(normalizedCodes);
        if (wards.size() != normalizedCodes.size()) {
            throw new ResourceNotFoundException("WARD_NOT_FOUND", "One or more ward codes were not found");
        }
        for (Ward ward : wards) {
            ward.setAssignedHubId(hubId);
        }
        return wardRepository.saveAll(wards).stream()
                .map(WardResponse::from)
                .toList();
    }

    @Transactional(readOnly = true)
    public List<WardResponse> listWardsByAssignedHub(UUID hubId) {
        return wardRepository.findByAssignedHubIdOrderByCodeAsc(hubId).stream()
                .map(WardResponse::from)
                .toList();
    }

    @Transactional(readOnly = true)
    public Map<UUID, List<WardResponse>> listWardsByAssignedHubIds(Collection<UUID> hubIds) {
        if (hubIds == null || hubIds.isEmpty()) {
            return Map.of();
        }
        Map<UUID, List<WardResponse>> grouped = new LinkedHashMap<>();
        for (Ward ward : wardRepository.findByAssignedHubIdInOrderByCodeAsc(hubIds)) {
            if (ward.getAssignedHubId() != null) {
                grouped.computeIfAbsent(ward.getAssignedHubId(), k -> new ArrayList<>())
                        .add(WardResponse.from(ward));
            }
        }
        return grouped;
    }

    @Transactional
    public Address createVerifiedAddressSnapshot(CreateVerifiedAddressRequest request, UUID verifiedByUserId) {
        String provCode = request.provinceCode().trim();
        String wardCode = request.wardCode().trim();
        String street = request.streetDetail().trim();

        Province province = provinceRepository.findById(provCode)
                .orElseThrow(() -> new ResourceNotFoundException("PROVINCE_NOT_FOUND", "Province not found: " + provCode));
        Ward ward = wardRepository.findById(wardCode)
                .orElseThrow(() -> new ResourceNotFoundException("WARD_NOT_FOUND", "Ward not found: " + wardCode));

        if (!ward.getProvince().getCode().equals(province.getCode())) {
            throw new BadRequestException("WARD_PROVINCE_MISMATCH", "Ward does not belong to the specified province");
        }

        BigDecimal lat = request.lat() != null ? request.lat() : ward.getCenterLat();
        BigDecimal lng = request.lng() != null ? request.lng() : ward.getCenterLng();
        String rawText = street + ", " + ward.getName() + ", " + province.getName();

        Address address = Address.builder()
                .rawText(rawText)
                .streetDetail(street)
                .province(province)
                .ward(ward)
                .lat(lat)
                .lng(lng)
                .matchScore(new BigDecimal("1.000"))
                .normalizationStatus(NormalizationStatus.VERIFIED)
                .verifiedBy(verifiedByUserId)
                .build();

        return addressRepository.save(address);
    }

    @Transactional(readOnly = true)
    public Address getAddressOrThrow(UUID addressId) {
        return addressRepository.findById(addressId)
                .orElseThrow(() -> new ResourceNotFoundException("ADDRESS_NOT_FOUND", "Address not found: " + addressId));
    }

    @Transactional(readOnly = true)
    public AddressResponse getAddressResponse(UUID addressId) {
        if (addressId == null) {
            return null;
        }
        return addressRepository.findById(addressId)
                .map(AddressResponse::from)
                .orElse(null);
    }

    @Transactional
    public AddressResponse updateAddressCoordinates(UUID addressId, BigDecimal lat, BigDecimal lng) {
        Address address = getAddressOrThrow(addressId);
        address.setLat(lat);
        address.setLng(lng);
        return AddressResponse.from(addressRepository.save(address));
    }

    @CacheEvict(value = CACHE_PROVINCES, allEntries = true)
    @Transactional
    public ProvinceResponse createProvince(CreateProvinceRequest request) {
        String code = request.code().trim().toUpperCase(Locale.ROOT);
        if (provinceRepository.existsById(code)) {
            throw new ConflictException("PROVINCE_ALREADY_EXISTS", "Province already exists: " + code);
        }
        Province saved = provinceRepository.save(Province.builder()
                .code(code)
                .name(request.name().trim())
                .region(request.region())
                .build());
        return ProvinceResponse.from(saved);
    }

    @CacheEvict(value = CACHE_WARDS_BY_PROVINCE, allEntries = true)
    @Transactional
    public WardResponse createWard(CreateWardRequest request) {
        String provinceCode = request.provinceCode().trim().toUpperCase(Locale.ROOT);
        String wardCode = request.code().trim().toUpperCase(Locale.ROOT);
        Province province = provinceRepository.findById(provinceCode)
                .orElseThrow(() -> new ResourceNotFoundException("PROVINCE_NOT_FOUND", "Province not found: " + provinceCode));
        if (wardRepository.existsById(wardCode)) {
            throw new ConflictException("WARD_ALREADY_EXISTS", "Ward already exists: " + wardCode);
        }
        Ward saved = wardRepository.save(Ward.builder()
                .code(wardCode)
                .province(province)
                .name(request.name().trim())
                .centerLat(request.centerLat())
                .centerLng(request.centerLng())
                .assignedHubId(request.assignedHubId())
                .build());
        return WardResponse.from(saved);
    }

    @CacheEvict(value = CACHE_PROVINCES, allEntries = true)
    @Transactional
    public ProvinceResponse updateProvince(String code, UpdateProvinceRequest request) {
        String normalizedCode = code != null ? code.trim().toUpperCase(Locale.ROOT) : "";
        Province province = provinceRepository.findById(normalizedCode)
                .orElseThrow(() -> new ResourceNotFoundException("PROVINCE_NOT_FOUND", "Province not found: " + code));
        province.setName(request.name().trim());
        province.setRegion(request.region());
        return ProvinceResponse.from(provinceRepository.save(province));
    }

    @CacheEvict(value = CACHE_WARDS_BY_PROVINCE, allEntries = true)
    @Transactional
    public WardResponse updateWard(String code, UpdateWardRequest request) {
        if ((request.centerLat() == null) != (request.centerLng() == null)) {
            throw new BadRequestException("INVALID_COORDINATES", "Both centerLat and centerLng must be provided together");
        }
        String normalizedCode = code != null ? code.trim().toUpperCase(Locale.ROOT) : "";
        Ward ward = wardRepository.findById(normalizedCode)
                .orElseThrow(() -> new ResourceNotFoundException("WARD_NOT_FOUND", "Ward not found: " + code));
        String provinceCode = request.provinceCode().trim().toUpperCase(Locale.ROOT);
        Province province = provinceRepository.findById(provinceCode)
                .orElseThrow(() -> new ResourceNotFoundException("PROVINCE_NOT_FOUND", "Province not found: " + provinceCode));
        ward.setProvince(province);
        ward.setName(request.name().trim());
        ward.setCenterLat(request.centerLat());
        ward.setCenterLng(request.centerLng());
        ward.setAssignedHubId(request.assignedHubId());
        return WardResponse.from(wardRepository.save(ward));
    }

    @CacheEvict(value = {CACHE_PROVINCES, CACHE_WARDS_BY_PROVINCE}, allEntries = true)
    @Transactional
    public Map<String, Integer> importCsv(MultipartFile file, String entityType, boolean upsert) {
        if (file == null || file.isEmpty()) {
            throw new BadRequestException("EMPTY_FILE", "CSV file is required");
        }
        List<List<String>> rows = readCsvRows(file);
        if (rows.size() < 2) {
            throw new BadRequestException("INVALID_CSV", "CSV must contain a header row and at least one data row");
        }

        Map<String, Integer> header = new HashMap<>();
        List<String> headerRow = rows.get(0);
        for (int i = 0; i < headerRow.size(); i++) {
            header.put(headerRow.get(i).trim().toLowerCase(Locale.ROOT), i);
        }

        int imported = 0;
        boolean isProvince = "PROVINCE".equalsIgnoreCase(entityType);
        if (isProvince) {
            Integer codeIdx = header.get("code");
            Integer nameIdx = header.get("name");
            Integer regionIdx = header.get("region");
            if (codeIdx == null || nameIdx == null || regionIdx == null) {
                throw new BadRequestException("INVALID_CSV_HEADER", "Province CSV requires code, name, region");
            }
            for (int r = 1; r < rows.size(); r++) {
                List<String> row = rows.get(r);
                String code = cell(row, codeIdx).toUpperCase(Locale.ROOT);
                String name = cell(row, nameIdx);
                String regionStr = cell(row, regionIdx).toUpperCase(Locale.ROOT);
                if (code.isEmpty() || name.isEmpty() || regionStr.isEmpty()) continue;
                Region region = Region.valueOf(regionStr);
                Province existing = provinceRepository.findById(code).orElse(null);
                if (existing != null) {
                    if (!upsert) continue;
                    existing.setName(name);
                    existing.setRegion(region);
                    existing.setIsActive(true);
                    provinceRepository.save(existing);
                } else {
                    provinceRepository.save(Province.builder().code(code).name(name).region(region).build());
                }
                imported++;
            }
        } else {
            Integer provIdx = header.get("province_code");
            Integer codeIdx = header.get("code");
            Integer nameIdx = header.get("name");
            Integer latIdx = header.get("center_lat");
            Integer lngIdx = header.get("center_lng");
            if (provIdx == null || codeIdx == null || nameIdx == null) {
                throw new BadRequestException("INVALID_CSV_HEADER", "Ward CSV requires province_code, code, name");
            }
            for (int r = 1; r < rows.size(); r++) {
                List<String> row = rows.get(r);
                String provCode = cell(row, provIdx).toUpperCase(Locale.ROOT);
                String code = cell(row, codeIdx).toUpperCase(Locale.ROOT);
                String name = cell(row, nameIdx);
                if (provCode.isEmpty() || code.isEmpty() || name.isEmpty()) continue;
                Province province = provinceRepository.findById(provCode)
                        .orElseThrow(() -> new ResourceNotFoundException("PROVINCE_NOT_FOUND", "Province not found: " + provCode));
                BigDecimal lat = parseDecimal(cell(row, latIdx));
                BigDecimal lng = parseDecimal(cell(row, lngIdx));
                Ward existing = wardRepository.findById(code).orElse(null);
                if (existing != null) {
                    if (!upsert) continue;
                    existing.setProvince(province);
                    existing.setName(name);
                    existing.setCenterLat(lat);
                    existing.setCenterLng(lng);
                    wardRepository.save(existing);
                } else {
                    wardRepository.save(Ward.builder()
                            .code(code)
                            .province(province)
                            .name(name)
                            .centerLat(lat)
                            .centerLng(lng)
                            .build());
                }
                imported++;
            }
        }
        return Map.of("imported", imported);
    }

    private List<List<String>> readCsvRows(MultipartFile file) {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(file.getInputStream(), StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line).append('\n');
            }
            String content = sb.toString().replaceFirst("^\uFEFF", "");
            List<List<String>> rows = new ArrayList<>();
            List<String> current = new ArrayList<>();
            StringBuilder field = new StringBuilder();
            boolean inQuotes = false;
            for (int i = 0; i < content.length(); i++) {
                char c = content.charAt(i);
                if (inQuotes) {
                    if (c == '"') {
                        if (i + 1 < content.length() && content.charAt(i + 1) == '"') {
                            field.append('"');
                            i++;
                        } else {
                            inQuotes = false;
                        }
                    } else {
                        field.append(c);
                    }
                } else if (c == '"') {
                    inQuotes = true;
                } else if (c == ',') {
                    current.add(field.toString().trim());
                    field.setLength(0);
                } else if (c == '\n' || c == '\r') {
                    if (c == '\r' && i + 1 < content.length() && content.charAt(i + 1) == '\n') i++;
                    current.add(field.toString().trim());
                    field.setLength(0);
                    if (current.stream().anyMatch(s -> !s.isEmpty())) rows.add(current);
                    current = new ArrayList<>();
                } else {
                    field.append(c);
                }
            }
            if (!field.isEmpty() || !current.isEmpty()) {
                current.add(field.toString().trim());
                if (current.stream().anyMatch(s -> !s.isEmpty())) rows.add(current);
            }
            return rows;
        } catch (IOException ex) {
            throw new BadRequestException("CSV_READ_ERROR", "Unable to read uploaded CSV file");
        }
    }

    private String cell(List<String> row, Integer idx) {
        if (idx == null || idx < 0 || idx >= row.size()) return "";
        return row.get(idx) != null ? row.get(idx).trim() : "";
    }

    private BigDecimal parseDecimal(String raw) {
        if (raw == null || raw.isBlank()) return null;
        return new BigDecimal(raw.trim());
    }
}
