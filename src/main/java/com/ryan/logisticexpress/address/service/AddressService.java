package com.ryan.logisticexpress.address.service;

import com.ryan.logisticexpress.address.dto.AddressNormalizationDtos.CreateProvinceRequest;
import com.ryan.logisticexpress.address.dto.AddressNormalizationDtos.CreateWardRequest;
import com.ryan.logisticexpress.address.dto.AddressNormalizationDtos.RegeocodeAddressResponse;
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
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

@Slf4j
@Service
@RequiredArgsConstructor
public class AddressService {

    public static final String CACHE_PROVINCES = "address:provinces";
    public static final String CACHE_WARDS_BY_PROVINCE = "address:wards:province";
    private static final String GOOGLE_GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json?language=vi&region=vn&components=country:VN&address=";
    private static final String GOONG_GEOCODE_URL = "https://rsapi.goong.io/geocode?address=";
    private static final String ARCGIS_GEOCODE_URL = "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?f=json&countryCode=VN&maxLocations=5&outFields=Addr_type,Match_addr&SingleLine=";
    private static final String PHOTON_GEOCODE_URL = "https://photon.komoot.io/api/?limit=5&q=";
    private static final String NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=vn&limit=3&q=";
    private static final double MAX_WARD_DEVIATION_KM = 15.0;
    private static final double VIEWBOX_DELTA_DEG = 0.08;
    private static final int UNICODE_CI_FLAGS = Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE | Pattern.UNICODE_CHARACTER_CLASS;

    private static final Pattern ABBR_DH = Pattern.compile("(?<![\\p{L}\\p{N}])đh\\.?(?![\\p{L}\\p{N}])", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_CD = Pattern.compile("(?<![\\p{L}\\p{N}])cđ\\.?(?![\\p{L}\\p{N}])", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_BV = Pattern.compile("(?<![\\p{L}\\p{N}])bv\\.?(?![\\p{L}\\p{N}])", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_KCN = Pattern.compile("(?<![\\p{L}\\p{N}])kcn(?![\\p{L}\\p{N}])", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_KDT = Pattern.compile("(?<![\\p{L}\\p{N}])kđt(?![\\p{L}\\p{N}])", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_TTTM = Pattern.compile("(?<![\\p{L}\\p{N}])tttm(?![\\p{L}\\p{N}])", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_QL = Pattern.compile("(?<![\\p{L}\\p{N}])ql\\s*(\\d+[a-z]?)(?![\\p{L}\\p{N}])", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_TL = Pattern.compile("(?<![\\p{L}\\p{N}])tl\\s*(\\d+[a-z]?)(?![\\p{L}\\p{N}])", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_KP = Pattern.compile("(?<![\\p{L}\\p{N}])kp\\.?\\s*(\\d+[a-z]?)(?![\\p{L}\\p{N}])", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_DUONG = Pattern.compile("(?<![\\p{L}\\p{N}])đ\\.\\s*", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_TP = Pattern.compile("(?<![\\p{L}\\p{N}])tp\\.\\s*", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_P = Pattern.compile("(?<![\\p{L}\\p{N}])p\\.\\s*", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_Q = Pattern.compile("(?<![\\p{L}\\p{N}])q\\.\\s*", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_H = Pattern.compile("(?<![\\p{L}\\p{N}])h\\.\\s*", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_TX = Pattern.compile("(?<![\\p{L}\\p{N}])tx\\.\\s*", UNICODE_CI_FLAGS);
    private static final Pattern ABBR_TT = Pattern.compile("(?<![\\p{L}\\p{N}])tt\\.\\s*", UNICODE_CI_FLAGS);
    private static final Pattern MULTI_SPACE = Pattern.compile("\\s+");

    private static final Set<String> GOOGLE_COARSE_TYPES = Set.of(
            "country", "administrative_area_level_1", "administrative_area_level_2",
            "administrative_area_level_3", "locality", "sublocality",
            "sublocality_level_1", "political", "postal_code"
    );
    private static final Set<String> GOOGLE_SPECIFIC_TYPES = Set.of(
            "street_address", "premise", "subpremise", "point_of_interest",
            "establishment", "route", "intersection", "plus_code"
    );
    private static final Set<String> ARCGIS_SPECIFIC_TYPES = Set.of(
            "POI", "PointAddress", "Subaddress", "StreetAddress",
            "StreetAddressExt", "StreetInt", "StreetName",
            "BuildingName", "DistanceMarker"
    );
    private static final Set<String> ARCGIS_HIGH_PRECISION_TYPES = Set.of(
            "POI", "PointAddress", "Subaddress", "StreetAddress", "BuildingName"
    );
    private static final Set<String> PHOTON_COARSE_TYPES = Set.of(
            "city", "county", "state", "country", "district", "locality"
    );
    private static final Set<String> NOMINATIM_COARSE_ADDR_TYPES = Set.of(
            "country", "state", "province", "region", "county", "city",
            "town", "village", "suburb", "quarter", "neighbourhood",
            "municipality", "city_district", "district", "administrative"
    );

    private static final HttpClient GEO_HTTP_CLIENT = HttpClient.newBuilder()
            .connectTimeout(Duration.ofMillis(2500))
            .build();
    private static final ObjectMapper GEO_OBJECT_MAPPER = new ObjectMapper();
    private static final Duration GEOCODE_MISS_TTL = Duration.ofMinutes(10);
    private static final Map<String, GeocodeResult> GEOCODE_CACHE = new ConcurrentHashMap<>();
    private static final Map<String, Instant> GEOCODE_MISS_CACHE = new ConcurrentHashMap<>();

    private final ProvinceRepository provinceRepository;
    private final WardRepository wardRepository;
    private final AddressRepository addressRepository;

    @Value("${app.geocoding.enabled:true}")
    private boolean geocodingEnabled = false;

    @Value("${app.maps.google-api-key:}")
    private String googleMapsApiKey = "";

    @Value("${app.maps.goong-api-key:}")
    private String goongApiKey = "";

    record GeocodeResult(BigDecimal lat, BigDecimal lng, String provider) {}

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
        if (hubId != null) {
            List<String> conflicting = wards.stream()
                    .filter(w -> w.getAssignedHubId() != null && !w.getAssignedHubId().equals(hubId))
                    .map(w -> w.getName() + " (" + w.getCode() + ")")
                    .toList();
            if (!conflicting.isEmpty()) {
                throw new ConflictException(
                        "WARD_ALREADY_ASSIGNED",
                        "Phường/Xã đã có bưu cục quản lý: " + String.join(", ", conflicting)
                                + ". Vui lòng gỡ khỏi bưu cục hiện tại trước khi phân lại."
                );
            }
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

        BigDecimal lat = request.lat();
        BigDecimal lng = request.lng();
        if (lat == null || lng == null) {
            GeocodeResult geocoded = resolveCoordinates(street, ward, province, false);
            lat = geocoded != null ? geocoded.lat() : ward.getCenterLat();
            lng = geocoded != null ? geocoded.lng() : ward.getCenterLng();
        }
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

    @Transactional(readOnly = true)
    public BigDecimal[] getWardCenter(String wardCode) {
        if (wardCode == null || wardCode.isBlank()) {
            return null;
        }
        return wardRepository.findById(wardCode.trim())
                .filter(w -> w.getCenterLat() != null && w.getCenterLng() != null)
                .map(w -> new BigDecimal[]{w.getCenterLat(), w.getCenterLng()})
                .orElse(null);
    }

    public BigDecimal[] resolveCoordinatesForSnapshot(String street, Ward ward, Province province) {
        GeocodeResult result = resolveCoordinates(street, ward, province, false);
        return result != null ? new BigDecimal[]{result.lat(), result.lng()} : null;
    }

    @Transactional
    public RegeocodeAddressResponse regeocodeAddress(UUID addressId) {
        Address address = getAddressOrThrow(addressId);
        Ward ward = address.getWard();
        Province province = address.getProvince();
        String street = address.getStreetDetail();

        if (ward != null && province != null && street != null && !street.isBlank()) {
            GeocodeResult result = resolveCoordinates(street, ward, province, true);
            if (result != null) {
                address.setLat(result.lat());
                address.setLng(result.lng());
                Address saved = addressRepository.save(address);
                return new RegeocodeAddressResponse(AddressResponse.from(saved), true, result.provider(), false);
            }
        }

        boolean isWardFallback = isAtWardCentroid(address.getLat(), address.getLng(), ward);
        return new RegeocodeAddressResponse(AddressResponse.from(address), false, null, isWardFallback);
    }

    private static boolean isAtWardCentroid(BigDecimal lat, BigDecimal lng, Ward ward) {
        if (lat == null || lng == null || ward == null || ward.getCenterLat() == null || ward.getCenterLng() == null) {
            return false;
        }
        return lat.subtract(ward.getCenterLat()).abs().compareTo(new BigDecimal("0.00001")) < 0
                && lng.subtract(ward.getCenterLng()).abs().compareTo(new BigDecimal("0.00001")) < 0;
    }

    static void clearGeocodeCaches() {
        GEOCODE_CACHE.clear();
        GEOCODE_MISS_CACHE.clear();
    }

    @Transactional
    public int regeocodeStaleAddresses(Collection<Address> addresses, int maxToAttempt) {
        if (!geocodingEnabled || addresses == null || addresses.isEmpty() || maxToAttempt <= 0) {
            return 0;
        }
        Set<UUID> seen = new LinkedHashSet<>();
        int attempted = 0;
        int updated = 0;
        for (Address address : addresses) {
            if (attempted >= maxToAttempt) {
                break;
            }
            if (address == null) {
                continue;
            }
            if (address.getId() != null && !seen.add(address.getId())) {
                continue;
            }
            Ward ward = address.getWard();
            Province province = address.getProvince();
            String street = address.getStreetDetail();
            if (ward == null || province == null || street == null || street.isBlank()) {
                continue;
            }
            boolean needsRegeocode = address.getLat() == null || address.getLng() == null
                    || isAtWardCentroid(address.getLat(), address.getLng(), ward);
            if (!needsRegeocode) {
                continue;
            }
            attempted++;
            GeocodeResult result = resolveCoordinates(street, ward, province, false);
            if (result != null) {
                address.setLat(result.lat());
                address.setLng(result.lng());
                addressRepository.save(address);
                updated++;
            }
        }
        return updated;
    }

    @Transactional
    public Map<String, Integer> regeocodeAllStaleAddresses(int limit) {
        int capped = Math.max(1, Math.min(limit, 50));
        List<Address> stale = addressRepository.findStaleOrMissingCoordinates(PageRequest.of(0, capped));
        int updated = 0;
        if (geocodingEnabled) {
            for (Address address : stale) {
                Ward ward = address.getWard();
                Province province = address.getProvince();
                String street = address.getStreetDetail();
                if (ward == null || province == null || street == null || street.isBlank()) {
                    continue;
                }
                GeocodeResult result = resolveCoordinates(street, ward, province, true);
                if (result != null) {
                    address.setLat(result.lat());
                    address.setLng(result.lng());
                    addressRepository.save(address);
                    updated++;
                }
            }
        }
        return Map.of("scanned", stale.size(), "updated", updated);
    }

    GeocodeResult resolveCoordinates(String street, Ward ward, Province province, boolean bypassCache) {
        if (!geocodingEnabled || street == null || street.isBlank() || ward == null || province == null) {
            return null;
        }
        String cacheKey = (street.trim().toLowerCase(Locale.ROOT) + "|" + ward.getCode());
        if (bypassCache) {
            GEOCODE_MISS_CACHE.remove(cacheKey);
        } else {
            GeocodeResult cached = GEOCODE_CACHE.get(cacheKey);
            if (cached != null) {
                return cached;
            }
            Instant missedAt = GEOCODE_MISS_CACHE.get(cacheKey);
            if (missedAt != null && Duration.between(missedAt, Instant.now()).compareTo(GEOCODE_MISS_TTL) < 0) {
                return null;
            }
            if (missedAt != null) {
                GEOCODE_MISS_CACHE.remove(cacheKey);
            }
        }

        List<String> queries = buildGeocodeQueries(street, ward, province);
        boolean hasWardCenter = ward.getCenterLat() != null && ward.getCenterLng() != null;

        GeocodeResult result = null;
        if (googleMapsApiKey != null && !googleMapsApiKey.isBlank()) {
            result = tryGoogleGeocode(queries, ward, googleMapsApiKey.trim());
        }
        if (result == null && goongApiKey != null && !goongApiKey.isBlank()) {
            result = tryGoongGeocode(queries, ward, goongApiKey.trim());
        }
        if (result == null) {
            result = tryArcGisGeocode(queries, ward, hasWardCenter);
        }
        if (result == null) {
            result = tryPhotonGeocode(queries, ward, hasWardCenter);
        }
        if (result == null) {
            result = tryNominatimGeocode(queries, ward, hasWardCenter);
        }

        if (result != null) {
            if (GEOCODE_CACHE.size() > 2000) {
                GEOCODE_CACHE.clear();
            }
            GEOCODE_CACHE.put(cacheKey, result);
            GEOCODE_MISS_CACHE.remove(cacheKey);
        } else {
            if (GEOCODE_MISS_CACHE.size() > 2000) {
                GEOCODE_MISS_CACHE.clear();
            }
            GEOCODE_MISS_CACHE.put(cacheKey, Instant.now());
        }
        return result;
    }

    private GeocodeResult tryGoogleGeocode(List<String> queries, Ward ward, String apiKey) {
        for (String q : queries) {
            String url = GOOGLE_GEOCODE_URL + URLEncoder.encode(q, StandardCharsets.UTF_8)
                    + "&key=" + URLEncoder.encode(apiKey, StandardCharsets.UTF_8);
            String body = fetchUrl(url);
            BigDecimal[] coords = parseGoogleGeocodeResponse(body, ward);
            if (coords != null) {
                return new GeocodeResult(coords[0], coords[1], "google");
            }
        }
        return null;
    }

    private GeocodeResult tryGoongGeocode(List<String> queries, Ward ward, String apiKey) {
        for (String q : queries) {
            String url = GOONG_GEOCODE_URL + URLEncoder.encode(q, StandardCharsets.UTF_8)
                    + "&api_key=" + URLEncoder.encode(apiKey, StandardCharsets.UTF_8);
            String body = fetchUrl(url);
            BigDecimal[] coords = parseGoongGeocodeResponse(body, ward);
            if (coords != null) {
                return new GeocodeResult(coords[0], coords[1], "goong");
            }
        }
        return null;
    }

    private GeocodeResult tryArcGisGeocode(List<String> queries, Ward ward, boolean hasWardCenter) {
        String locParam = hasWardCenter
                ? String.format(Locale.US, "&location=%.6f,%.6f", ward.getCenterLng().doubleValue(), ward.getCenterLat().doubleValue())
                : "";
        for (String q : queries) {
            String url = ARCGIS_GEOCODE_URL + URLEncoder.encode(q, StandardCharsets.UTF_8) + locParam;
            String body = fetchUrl(url);
            BigDecimal[] coords = parseArcGisGeocodeResponse(body, ward);
            if (coords != null) {
                return new GeocodeResult(coords[0], coords[1], "arcgis");
            }
        }
        return null;
    }

    private GeocodeResult tryPhotonGeocode(List<String> queries, Ward ward, boolean hasWardCenter) {
        String biasParam = hasWardCenter
                ? String.format(Locale.US, "&lat=%.6f&lon=%.6f", ward.getCenterLat().doubleValue(), ward.getCenterLng().doubleValue())
                : "";
        for (String q : queries) {
            String url = PHOTON_GEOCODE_URL + URLEncoder.encode(q, StandardCharsets.UTF_8) + biasParam;
            String body = fetchUrl(url);
            BigDecimal[] coords = parsePhotonGeocodeResponse(body, ward);
            if (coords != null) {
                return new GeocodeResult(coords[0], coords[1], "photon");
            }
        }
        return null;
    }

    private GeocodeResult tryNominatimGeocode(List<String> queries, Ward ward, boolean hasWardCenter) {
        String viewboxParam = "";
        if (hasWardCenter) {
            double cLat = ward.getCenterLat().doubleValue();
            double cLng = ward.getCenterLng().doubleValue();
            viewboxParam = String.format(Locale.US, "&viewbox=%.6f,%.6f,%.6f,%.6f",
                    cLng - VIEWBOX_DELTA_DEG, cLat + VIEWBOX_DELTA_DEG,
                    cLng + VIEWBOX_DELTA_DEG, cLat - VIEWBOX_DELTA_DEG);
        }
        for (int i = 0; i < queries.size(); i++) {
            boolean bounded = hasWardCenter && i > 0;
            String url = buildNominatimUrl(queries.get(i), viewboxParam, bounded);
            String body = fetchUrl(url);
            BigDecimal[] coords = parseNominatimGeocodeResponse(body, ward);
            if (coords != null) {
                return new GeocodeResult(coords[0], coords[1], "nominatim");
            }
        }
        return null;
    }

    static String expandVietnameseAbbreviations(String street) {
        if (street == null || street.isBlank()) {
            return "";
        }
        String s = street.trim();
        s = ABBR_DH.matcher(s).replaceAll("Đại học");
        s = ABBR_CD.matcher(s).replaceAll("Cao đẳng");
        s = ABBR_BV.matcher(s).replaceAll("Bệnh viện");
        s = ABBR_KCN.matcher(s).replaceAll("Khu công nghiệp");
        s = ABBR_KDT.matcher(s).replaceAll("Khu đô thị");
        s = ABBR_TTTM.matcher(s).replaceAll("Trung tâm thương mại");
        s = ABBR_QL.matcher(s).replaceAll("Quốc lộ $1");
        s = ABBR_TL.matcher(s).replaceAll("Tỉnh lộ $1");
        s = ABBR_KP.matcher(s).replaceAll("Khu phố $1");
        s = ABBR_DUONG.matcher(s).replaceAll("Đường ");
        s = ABBR_TP.matcher(s).replaceAll("Thành phố ");
        s = ABBR_P.matcher(s).replaceAll("Phường ");
        s = ABBR_Q.matcher(s).replaceAll("Quận ");
        s = ABBR_H.matcher(s).replaceAll("Huyện ");
        s = ABBR_TX.matcher(s).replaceAll("Thị xã ");
        s = ABBR_TT.matcher(s).replaceAll("Thị trấn ");
        return MULTI_SPACE.matcher(s).replaceAll(" ").trim();
    }

    static String stripLeadingHouseNumber(String street) {
        if (street == null) {
            return "";
        }
        String s = street.trim();
        s = s.replaceFirst("^(?i)(số\\s+)?[0-9]+[0-9A-Za-z/\\-]*\\s+", "");
        s = s.replaceFirst("(?i)^hẻm\\s+[0-9]+[0-9A-Za-z/\\-]*\\s+", "");
        return s.trim();
    }

    static List<String> buildGeocodeQueries(String street, Ward ward, Province province) {
        LinkedHashSet<String> queries = new LinkedHashSet<>();
        String rawStreet = street != null ? street.trim() : "";
        String expanded = expandVietnameseAbbreviations(rawStreet);
        String wardName = ward != null && ward.getName() != null ? ward.getName().trim() : "";
        String provName = province != null && province.getName() != null ? province.getName().trim() : "";

        if (!expanded.isBlank() && !wardName.isBlank() && !provName.isBlank()) {
            queries.add(expanded + ", " + wardName + ", " + provName);
        }
        if (!expanded.isBlank() && !provName.isBlank()) {
            queries.add(expanded + ", " + provName);
        }
        String stripped = stripLeadingHouseNumber(expanded);
        if (!stripped.isBlank() && !stripped.equalsIgnoreCase(expanded) && !provName.isBlank()) {
            queries.add(stripped + ", " + provName);
        }
        if (!rawStreet.isBlank() && !provName.isBlank()) {
            queries.add(rawStreet + ", " + provName);
        }
        return new ArrayList<>(queries);
    }

    private static String buildNominatimUrl(String query, String viewboxParam, boolean bounded) {
        String encoded = URLEncoder.encode(query, StandardCharsets.UTF_8);
        return NOMINATIM_SEARCH_URL + encoded + viewboxParam + (bounded ? "&bounded=1" : "");
    }

    String fetchUrl(String url) {
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofMillis(3000))
                    .header("User-Agent", "LogisticExpress/1.0")
                    .header("Accept-Language", "vi")
                    .GET()
                    .build();
            HttpResponse<String> res = GEO_HTTP_CLIENT.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() != 200 || res.body() == null || res.body().isBlank()) {
                return null;
            }
            return res.body();
        } catch (Exception ex) {
            log.debug("Geocode request failed for url {}: {}", url, ex.getMessage());
            return null;
        }
    }

    static BigDecimal[] parseGoogleGeocodeResponse(String json, Ward ward) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            JsonNode root = GEO_OBJECT_MAPPER.readTree(json);
            if (!"OK".equals(root.path("status").asText())) {
                return null;
            }
            JsonNode results = root.path("results");
            if (!results.isArray()) {
                return null;
            }
            for (JsonNode item : results) {
                JsonNode loc = item.path("geometry").path("location");
                if (!loc.hasNonNull("lat") || !loc.hasNonNull("lng")) {
                    continue;
                }
                String locType = item.path("geometry").path("location_type").asText("");
                boolean exactLocType = "ROOFTOP".equals(locType) || "RANGE_INTERPOLATED".equals(locType);
                boolean hasSpecificType = false;
                boolean hasOnlyCoarse = true;
                JsonNode types = item.path("types");
                if (types.isArray() && !types.isEmpty()) {
                    for (JsonNode t : types) {
                        String tv = t.asText("");
                        if (GOOGLE_SPECIFIC_TYPES.contains(tv)) {
                            hasSpecificType = true;
                            hasOnlyCoarse = false;
                        } else if (!GOOGLE_COARSE_TYPES.contains(tv)) {
                            hasOnlyCoarse = false;
                        }
                    }
                } else {
                    hasOnlyCoarse = false;
                }
                if (hasOnlyCoarse && !exactLocType && !hasSpecificType) {
                    continue;
                }
                BigDecimal[] coords = new BigDecimal[]{
                        scaleCoord(loc.get("lat").asDouble()),
                        scaleCoord(loc.get("lng").asDouble())
                };
                if (isWithinWardSanityRadius(coords, ward)) {
                    return coords;
                }
            }
        } catch (Exception ex) {
            log.debug("Failed to parse Google geocode response: {}", ex.getMessage());
        }
        return null;
    }

    static BigDecimal[] parseGoongGeocodeResponse(String json, Ward ward) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            JsonNode root = GEO_OBJECT_MAPPER.readTree(json);
            JsonNode results = root.path("results");
            if (!results.isArray()) {
                return null;
            }
            for (JsonNode item : results) {
                JsonNode loc = item.path("geometry").path("location");
                if (!loc.hasNonNull("lat") || !loc.hasNonNull("lng")) {
                    continue;
                }
                BigDecimal[] coords = new BigDecimal[]{
                        scaleCoord(loc.get("lat").asDouble()),
                        scaleCoord(loc.get("lng").asDouble())
                };
                if (isWithinWardSanityRadius(coords, ward)) {
                    return coords;
                }
            }
        } catch (Exception ex) {
            log.debug("Failed to parse Goong geocode response: {}", ex.getMessage());
        }
        return null;
    }

    static BigDecimal[] parseArcGisGeocodeResponse(String json, Ward ward) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            JsonNode root = GEO_OBJECT_MAPPER.readTree(json);
            JsonNode candidates = root.path("candidates");
            if (!candidates.isArray()) {
                return null;
            }
            BigDecimal[] bestCoords = null;
            double bestEffectiveScore = -1.0;
            for (JsonNode cand : candidates) {
                double score = cand.path("score").asDouble(0.0);
                if (score < 70.0) {
                    continue;
                }
                String addrType = cand.path("attributes").path("Addr_type").asText("");
                if (!ARCGIS_SPECIFIC_TYPES.contains(addrType)) {
                    continue;
                }
                JsonNode loc = cand.path("location");
                if (!loc.hasNonNull("x") || !loc.hasNonNull("y")) {
                    continue;
                }
                // ArcGIS returns x = longitude, y = latitude
                BigDecimal[] coords = new BigDecimal[]{
                        scaleCoord(loc.get("y").asDouble()),
                        scaleCoord(loc.get("x").asDouble())
                };
                if (!isWithinWardSanityRadius(coords, ward)) {
                    continue;
                }
                double effectiveScore = score + (ARCGIS_HIGH_PRECISION_TYPES.contains(addrType) ? 5.0 : 0.0);
                if (effectiveScore > bestEffectiveScore) {
                    bestEffectiveScore = effectiveScore;
                    bestCoords = coords;
                }
            }
            return bestCoords;
        } catch (Exception ex) {
            log.debug("Failed to parse ArcGIS geocode response: {}", ex.getMessage());
        }
        return null;
    }

    static BigDecimal[] parsePhotonGeocodeResponse(String json, Ward ward) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            JsonNode root = GEO_OBJECT_MAPPER.readTree(json);
            JsonNode features = root.path("features");
            if (!features.isArray()) {
                return null;
            }
            for (JsonNode feature : features) {
                JsonNode props = feature.path("properties");
                String countryCode = props.path("countrycode").asText("");
                if (!countryCode.isBlank() && !"VN".equalsIgnoreCase(countryCode)) {
                    continue;
                }
                if ("boundary".equalsIgnoreCase(props.path("osm_key").asText(""))) {
                    continue;
                }
                String type = props.path("type").asText("");
                if (PHOTON_COARSE_TYPES.contains(type.toLowerCase(Locale.ROOT))) {
                    continue;
                }
                JsonNode coordsNode = feature.path("geometry").path("coordinates");
                if (!coordsNode.isArray() || coordsNode.size() < 2) {
                    continue;
                }
                // GeoJSON coordinates are [longitude, latitude]
                BigDecimal[] coords = new BigDecimal[]{
                        scaleCoord(coordsNode.get(1).asDouble()),
                        scaleCoord(coordsNode.get(0).asDouble())
                };
                if (isWithinWardSanityRadius(coords, ward)) {
                    return coords;
                }
            }
        } catch (Exception ex) {
            log.debug("Failed to parse Photon geocode response: {}", ex.getMessage());
        }
        return null;
    }

    static BigDecimal[] parseNominatimGeocodeResponse(String json, Ward ward) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            JsonNode arr = GEO_OBJECT_MAPPER.readTree(json);
            if (!arr.isArray()) {
                return null;
            }
            for (JsonNode item : arr) {
                if ("boundary".equalsIgnoreCase(item.path("class").asText(""))) {
                    continue;
                }
                String addrType = item.path("addresstype").asText("");
                if (NOMINATIM_COARSE_ADDR_TYPES.contains(addrType.toLowerCase(Locale.ROOT))) {
                    continue;
                }
                if (!item.hasNonNull("lat") || !item.hasNonNull("lon")) {
                    continue;
                }
                BigDecimal[] coords = new BigDecimal[]{
                        new BigDecimal(item.get("lat").asText()).setScale(6, RoundingMode.HALF_UP),
                        new BigDecimal(item.get("lon").asText()).setScale(6, RoundingMode.HALF_UP)
                };
                if (isWithinWardSanityRadius(coords, ward)) {
                    return coords;
                }
            }
        } catch (Exception ex) {
            log.debug("Failed to parse Nominatim geocode response: {}", ex.getMessage());
        }
        return null;
    }

    private static BigDecimal scaleCoord(double val) {
        return BigDecimal.valueOf(val).setScale(6, RoundingMode.HALF_UP);
    }

    static boolean isWithinWardSanityRadius(BigDecimal[] coords, Ward ward) {
        if (coords == null || coords.length < 2 || coords[0] == null || coords[1] == null) {
            return false;
        }
        if (ward.getCenterLat() == null || ward.getCenterLng() == null) {
            return true;
        }
        double lat1 = Math.toRadians(ward.getCenterLat().doubleValue());
        double lat2 = Math.toRadians(coords[0].doubleValue());
        double dLat = lat2 - lat1;
        double dLng = Math.toRadians(coords[1].doubleValue() - ward.getCenterLng().doubleValue());
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        double distKm = 6371.0 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return distKm <= MAX_WARD_DEVIATION_KM;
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
        if (request.assignedHubId() != null
                && ward.getAssignedHubId() != null
                && !ward.getAssignedHubId().equals(request.assignedHubId())) {
            throw new ConflictException(
                    "WARD_ALREADY_ASSIGNED",
                    "Phường/Xã " + ward.getName() + " (" + ward.getCode()
                            + ") đã có bưu cục quản lý. Vui lòng gỡ khỏi bưu cục hiện tại trước khi phân lại."
            );
        }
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
