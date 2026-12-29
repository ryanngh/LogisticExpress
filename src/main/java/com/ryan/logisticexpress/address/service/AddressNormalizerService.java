package com.ryan.logisticexpress.address.service;

import com.ryan.logisticexpress.address.dto.AddressNormalizationDtos.*;
import com.ryan.logisticexpress.address.dto.AddressResponse;
import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.address.entity.AdministrativeMapping;
import com.ryan.logisticexpress.address.entity.Province;
import com.ryan.logisticexpress.address.entity.Ward;
import com.ryan.logisticexpress.address.enums.NormalizationStatus;
import com.ryan.logisticexpress.address.repository.AddressRepository;
import com.ryan.logisticexpress.address.repository.AdministrativeMappingRepository;
import com.ryan.logisticexpress.address.repository.AdministrativeMappingRepository.MappingMatchProjection;
import com.ryan.logisticexpress.address.repository.ProvinceRepository;
import com.ryan.logisticexpress.address.repository.ProvinceRepository.ProvinceMatchProjection;
import com.ryan.logisticexpress.address.repository.WardRepository;
import com.ryan.logisticexpress.address.repository.WardRepository.WardMatchProjection;
import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ConflictException;
import com.ryan.logisticexpress.common.exception.ResourceNotFoundException;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.Normalizer;
import java.util.*;
import java.util.regex.Pattern;

@Service
@RequiredArgsConstructor
public class AddressNormalizerService {

    public static final double VERIFIED_THRESHOLD = 0.85;
    public static final double SUGGESTED_THRESHOLD = 0.50;
    private static final double MIN_CANDIDATE_SCORE = 0.45;
    private static final double AMBIGUITY_MARGIN = 0.05;

    private static final int UNICODE_FLAGS = Pattern.UNICODE_CHARACTER_CLASS | Pattern.UNICODE_CASE;

    private static final Pattern P1_HCM_COMPOUND = Pattern.compile("\\bt\\.?p\\.?\\s*(?:hcm|hồ chí minh)\\b", UNICODE_FLAGS);
    private static final Pattern P1_TPHCM = Pattern.compile("\\btphcm\\b", UNICODE_FLAGS);
    private static final Pattern P1_HCM = Pattern.compile("\\bhcm\\b", UNICODE_FLAGS);
    private static final Pattern P1_HN_COMPOUND = Pattern.compile("\\bt\\.?p\\.?\\s*(?:hn|hà nội)\\b", UNICODE_FLAGS);
    private static final Pattern P1_TPHN = Pattern.compile("\\btphn\\b", UNICODE_FLAGS);
    private static final Pattern P1_HN = Pattern.compile("\\bhn\\b", UNICODE_FLAGS);

    private static final Pattern P2_TP = Pattern.compile("\\b(?:t\\.?p|tp)(?:\\.(?=\\s|$|\\p{L})|\\b)\\s*", UNICODE_FLAGS);
    private static final Pattern P2_TX = Pattern.compile("\\btx(?:\\.(?=\\s|$|\\p{L})|\\b)\\s*", UNICODE_FLAGS);
    private static final Pattern P2_TT = Pattern.compile("\\btt(?:\\.(?=\\s|$|\\p{L})|\\b)\\s*", UNICODE_FLAGS);
    private static final Pattern P2_H = Pattern.compile("\\bh(?:\\.(?=\\s|$|\\p{L})|\\b)\\s*", UNICODE_FLAGS);
    private static final Pattern P2_Q_NUM = Pattern.compile("\\bq\\.?\\s*(\\d+)\\b", UNICODE_FLAGS);
    private static final Pattern P2_P_NUM = Pattern.compile("\\bp\\.?\\s*(\\d+)\\b", UNICODE_FLAGS);
    private static final Pattern P2_Q_DOT = Pattern.compile("\\bq\\.(?=\\s|$|\\p{L})\\s*", UNICODE_FLAGS);
    private static final Pattern P2_P_DOT = Pattern.compile("\\bp\\.(?=\\s|$|\\p{L})\\s*", UNICODE_FLAGS);

    private static final Pattern P3_WHITESPACE = Pattern.compile("\\s+", UNICODE_FLAGS);
    private static final Pattern P3_SG = Pattern.compile("(?<!phường\\s)\\bsg\\b", UNICODE_FLAGS);

    private static final Pattern PART_SEPARATOR = Pattern.compile("[,;]+", UNICODE_FLAGS);
    private static final Pattern PROVINCE_PREFIX = Pattern.compile("^(?:thành phố|tp\\.?|tỉnh)\\s+", UNICODE_FLAGS);
    private static final Pattern DISTRICT_PREFIX = Pattern.compile("^(?:quận|huyện|thị xã|thành phố)\\s+", UNICODE_FLAGS);
    private static final Pattern WARD_PREFIX = Pattern.compile("^(?:phường|xã|thị trấn)\\s+", UNICODE_FLAGS);

    private final ProvinceRepository provinceRepository;
    private final WardRepository wardRepository;
    private final AdministrativeMappingRepository mappingRepository;
    private final AddressRepository addressRepository;

    @Autowired(required = false)
    private AddressService addressService;

    public String preprocessText(String rawText) {
        if (rawText == null) {
            return "";
        }
        String text = Normalizer.normalize(rawText, Normalizer.Form.NFC).toLowerCase(Locale.ROOT);

        text = P1_HCM_COMPOUND.matcher(text).replaceAll("thành phố hồ chí minh");
        text = P1_TPHCM.matcher(text).replaceAll("thành phố hồ chí minh");
        text = P1_HCM.matcher(text).replaceAll("thành phố hồ chí minh");
        text = P1_HN_COMPOUND.matcher(text).replaceAll("thành phố hà nội");
        text = P1_TPHN.matcher(text).replaceAll("thành phố hà nội");
        text = P1_HN.matcher(text).replaceAll("thành phố hà nội");

        text = P2_TP.matcher(text).replaceAll("thành phố ");
        text = P2_TX.matcher(text).replaceAll("thị xã ");
        text = P2_TT.matcher(text).replaceAll("thị trấn ");
        text = P2_H.matcher(text).replaceAll("huyện ");
        text = P2_Q_NUM.matcher(text).replaceAll("quận $1");
        text = P2_P_NUM.matcher(text).replaceAll("phường $1");
        text = P2_Q_DOT.matcher(text).replaceAll("quận ");
        text = P2_P_DOT.matcher(text).replaceAll("phường ");

        text = P3_WHITESPACE.matcher(text).replaceAll(" ").trim();
        text = P3_SG.matcher(text).replaceAll("thành phố hồ chí minh");
        return P3_WHITESPACE.matcher(text).replaceAll(" ").trim();
    }

    @Transactional(readOnly = true)
    public NormalizeAddressResponse normalize(NormalizeAddressRequest request) {
        if (request == null || request.rawText() == null || request.rawText().isBlank()) {
            throw new BadRequestException("INVALID_ADDRESS_TEXT", "Raw address text is required");
        }
        return evaluate(request.rawText().trim(), request.streetDetail(), request.queueUnverified(), null);
    }

    @Transactional
    public NormalizeAddressResponse normalizeAndPersist(NormalizeAddressRequest request, UUID actorUserId) {
        if (request == null || request.rawText() == null || request.rawText().isBlank()) {
            throw new BadRequestException("INVALID_ADDRESS_TEXT", "Raw address text is required");
        }
        String rawText = request.rawText().trim();
        NormalizeAddressResponse evaluated = evaluate(rawText, request.streetDetail(), request.queueUnverified(), null);

        if (!request.queueUnverified() && evaluated.status() != NormalizationStatus.VERIFIED) {
            throw new BadRequestException(
                    "ADDRESS_NOT_VERIFIED",
                    "Address could not be auto-verified (status: " + evaluated.status() + ", score: " + evaluated.matchScore() + ")"
            );
        }

        Province province = evaluated.provinceCode() != null
                ? provinceRepository.findById(evaluated.provinceCode()).orElse(null)
                : null;
        Ward ward = evaluated.wardCode() != null
                ? wardRepository.findById(evaluated.wardCode()).orElse(null)
                : null;

        Address saved = addressRepository.save(Address.builder()
                .rawText(rawText)
                .streetDetail(evaluated.streetDetail())
                .legacyDistrict(evaluated.legacyDistrict())
                .legacyWard(evaluated.legacyWard())
                .province(province)
                .ward(ward)
                .lat(evaluated.lat())
                .lng(evaluated.lng())
                .matchScore(evaluated.matchScore())
                .normalizationStatus(evaluated.status())
                .verifiedBy(evaluated.status() == NormalizationStatus.VERIFIED ? actorUserId : null)
                .build());

        return new NormalizeAddressResponse(
                saved.getId(),
                evaluated.rawText(),
                evaluated.normalizedText(),
                evaluated.streetDetail(),
                evaluated.legacyDistrict(),
                evaluated.legacyWard(),
                evaluated.status(),
                evaluated.matchScore(),
                evaluated.ambiguousSplit(),
                evaluated.provinceCode(),
                evaluated.provinceName(),
                evaluated.wardCode(),
                evaluated.wardName(),
                evaluated.assignedHubId(),
                evaluated.lat(),
                evaluated.lng(),
                evaluated.candidates()
        );
    }

    @Transactional(readOnly = true)
    public Page<AdministrativeMappingResponse> listMappings(
            String keyword,
            String provinceCode,
            String wardCode,
            Pageable pageable
    ) {
        String cleanKeyword = keyword != null ? keyword.trim() : "";
        String escapedKeyword = cleanKeyword.isEmpty()
                ? ""
                : cleanKeyword.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
        String cleanProvince = provinceCode != null ? provinceCode.trim() : "";
        String cleanWard = wardCode != null ? wardCode.trim() : "";
        return mappingRepository.searchMappings(escapedKeyword, cleanProvince, cleanWard, pageable)
                .map(AdministrativeMappingResponse::from);
    }

    @Transactional
    public AdministrativeMappingResponse createMapping(AdministrativeMappingRequest request) {
        Province province = provinceRepository.findById(request.newProvinceCode().trim())
                .orElseThrow(() -> new ResourceNotFoundException("PROVINCE_NOT_FOUND", "Province not found: " + request.newProvinceCode()));
        Ward ward = wardRepository.findById(request.newWardCode().trim())
                .orElseThrow(() -> new ResourceNotFoundException("WARD_NOT_FOUND", "Ward not found: " + request.newWardCode()));

        if (!ward.getProvince().getCode().equals(province.getCode())) {
            throw new BadRequestException("WARD_PROVINCE_MISMATCH", "Ward does not belong to the specified province");
        }

        String legacyProvince = request.legacyProvinceName().trim();
        String legacyDistrict = request.legacyDistrictName().trim();
        String legacyWard = request.legacyWardName().trim();
        if (mappingRepository.existsByLegacyProvinceNameIgnoreCaseAndLegacyDistrictNameIgnoreCaseAndLegacyWardNameIgnoreCaseAndNewWard_Code(
                legacyProvince, legacyDistrict, legacyWard, ward.getCode()
        )) {
            throw new ConflictException("MAPPING_ALREADY_EXISTS", "Administrative mapping already exists for this legacy and target ward");
        }

        AdministrativeMapping saved = mappingRepository.save(AdministrativeMapping.builder()
                .legacyProvinceName(legacyProvince)
                .legacyDistrictName(legacyDistrict)
                .legacyWardName(legacyWard)
                .aliasKeywords(trimToNull(request.aliasKeywords()))
                .newProvince(province)
                .newWard(ward)
                .build());
        return AdministrativeMappingResponse.from(saved);
    }

    @Transactional
    public AdministrativeMappingResponse updateMapping(UUID id, AdministrativeMappingRequest request) {
        AdministrativeMapping mapping = mappingRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("MAPPING_NOT_FOUND", "Administrative mapping not found: " + id));
        Province province = provinceRepository.findById(request.newProvinceCode().trim())
                .orElseThrow(() -> new ResourceNotFoundException("PROVINCE_NOT_FOUND", "Province not found: " + request.newProvinceCode()));
        Ward ward = wardRepository.findById(request.newWardCode().trim())
                .orElseThrow(() -> new ResourceNotFoundException("WARD_NOT_FOUND", "Ward not found: " + request.newWardCode()));

        if (!ward.getProvince().getCode().equals(province.getCode())) {
            throw new BadRequestException("WARD_PROVINCE_MISMATCH", "Ward does not belong to the specified province");
        }

        mapping.setLegacyProvinceName(request.legacyProvinceName().trim());
        mapping.setLegacyDistrictName(request.legacyDistrictName().trim());
        mapping.setLegacyWardName(request.legacyWardName().trim());
        mapping.setAliasKeywords(trimToNull(request.aliasKeywords()));
        mapping.setNewProvince(province);
        mapping.setNewWard(ward);
        return AdministrativeMappingResponse.from(mappingRepository.save(mapping));
    }

    @Transactional
    public void deleteMapping(UUID id) {
        if (!mappingRepository.existsById(id)) {
            throw new ResourceNotFoundException("MAPPING_NOT_FOUND", "Administrative mapping not found: " + id);
        }
        mappingRepository.deleteById(id);
    }

    @Transactional(readOnly = true)
    public Page<QueuedAddressResponse> listManualReviewQueue(Pageable pageable) {
        return addressRepository.findByNormalizationStatusOrderByCreatedAtDesc(
                NormalizationStatus.MANUAL_REVIEW_QUEUE,
                pageable
        ).map(QueuedAddressResponse::from);
    }

    @Transactional(readOnly = true)
    public long countManualReviewQueue() {
        return addressRepository.countByNormalizationStatus(NormalizationStatus.MANUAL_REVIEW_QUEUE);
    }

    @Transactional
    public AddressResponse verifyQueuedAddress(UUID addressId, VerifyQueuedAddressRequest request, UUID reviewerUserId) {
        Address address = addressRepository.findById(addressId)
                .orElseThrow(() -> new ResourceNotFoundException("ADDRESS_NOT_FOUND", "Address not found: " + addressId));

        Province province = provinceRepository.findById(request.provinceCode().trim())
                .orElseThrow(() -> new ResourceNotFoundException("PROVINCE_NOT_FOUND", "Province not found: " + request.provinceCode()));
        Ward ward = wardRepository.findById(request.wardCode().trim())
                .orElseThrow(() -> new ResourceNotFoundException("WARD_NOT_FOUND", "Ward not found: " + request.wardCode()));

        if (!ward.getProvince().getCode().equals(province.getCode())) {
            throw new BadRequestException("WARD_PROVINCE_MISMATCH", "Ward does not belong to the specified province");
        }

        address.setProvince(province);
        address.setWard(ward);
        if (request.streetDetail() != null && !request.streetDetail().isBlank()) {
            address.setStreetDetail(request.streetDetail().trim());
        }
        if (request.lat() != null && request.lng() != null) {
            address.setLat(request.lat());
            address.setLng(request.lng());
        } else {
            BigDecimal[] geocoded = addressService != null
                    ? addressService.resolveCoordinatesForSnapshot(address.getStreetDetail(), ward, province)
                    : null;
            address.setLat(geocoded != null ? geocoded[0] : ward.getCenterLat());
            address.setLng(geocoded != null ? geocoded[1] : ward.getCenterLng());
        }
        address.setMatchScore(new BigDecimal("1.000"));
        address.setNormalizationStatus(NormalizationStatus.VERIFIED);
        address.setVerifiedBy(reviewerUserId);
        Address saved = addressRepository.save(address);

        if (request.createMapping()
                && address.getLegacyDistrict() != null && !address.getLegacyDistrict().isBlank()
                && address.getLegacyWard() != null && !address.getLegacyWard().isBlank()) {
            String legacyProvince = (request.legacyProvinceName() != null && !request.legacyProvinceName().isBlank())
                    ? request.legacyProvinceName().trim()
                    : province.getName();
            String legacyDistrict = address.getLegacyDistrict().trim();
            String legacyWard = address.getLegacyWard().trim();
            if (!mappingRepository.existsByLegacyProvinceNameIgnoreCaseAndLegacyDistrictNameIgnoreCaseAndLegacyWardNameIgnoreCaseAndNewWard_Code(
                    legacyProvince, legacyDistrict, legacyWard, ward.getCode()
            )) {
                mappingRepository.save(AdministrativeMapping.builder()
                        .legacyProvinceName(legacyProvince)
                        .legacyDistrictName(legacyDistrict)
                        .legacyWardName(legacyWard)
                        .newProvince(province)
                        .newWard(ward)
                        .build());
            }
        }

        return AddressResponse.from(saved);
    }

    private NormalizeAddressResponse evaluate(
            String rawText,
            String explicitStreet,
            boolean queueUnverified,
            UUID addressId
    ) {
        String normalizedText = preprocessText(rawText);
        ParsedAddress parsed = parseComponents(normalizedText, explicitStreet);

        MatchResult directResult = matchDirectTwoTier(parsed);
        if (parsed.districtPart().isEmpty()
                && !directResult.ambiguousSplit()
                && directResult.bestScore() >= VERIFIED_THRESHOLD) {
            return buildResponse(addressId, rawText, normalizedText, parsed, directResult, queueUnverified);
        }

        MatchResult mappingResult = matchLegacyMappings(normalizedText, parsed);

        MatchResult chosen = selectWinner(parsed, directResult, mappingResult);
        return buildResponse(addressId, rawText, normalizedText, parsed, chosen, queueUnverified);
    }

    private MatchResult matchDirectTwoTier(ParsedAddress parsed) {
        if (parsed.wardPart().isEmpty()) {
            return MatchResult.empty();
        }

        String matchedProvinceCode = "";
        double provinceScore = 1.0;
        if (!parsed.provincePart().isEmpty()) {
            List<ProvinceMatchProjection> provMatches = provinceRepository.findBestMatches(
                    parsed.provincePart(),
                    stripPrefix(parsed.provincePart(), PROVINCE_PREFIX),
                    MIN_CANDIDATE_SCORE
            );
            if (!provMatches.isEmpty()) {
                matchedProvinceCode = provMatches.get(0).getCode();
                provinceScore = safeScore(provMatches.get(0).getScore());
            } else {
                return MatchResult.empty();
            }
        }

        List<WardMatchProjection> wardMatches = wardRepository.findBestMatches(
                matchedProvinceCode,
                parsed.wardPart(),
                stripPrefix(parsed.wardPart(), WARD_PREFIX),
                MIN_CANDIDATE_SCORE
        );
        if (wardMatches.isEmpty()) {
            return MatchResult.empty();
        }

        List<ScoredWard> scored = new ArrayList<>();
        for (WardMatchProjection w : wardMatches) {
            double wScore = safeScore(w.getScore());
            double combined = parsed.provincePart().isEmpty()
                    ? wScore
                    : (0.70 * wScore + 0.30 * provinceScore);
            scored.add(new ScoredWard(w.getCode(), clampScore(combined), "DIRECT_2_TIER"));
        }
        return aggregateMatches(scored);
    }

    private MatchResult matchLegacyMappings(String normalizedText, ParsedAddress parsed) {
        List<MappingMatchProjection> matches = mappingRepository.findBestMatches(
                normalizedText,
                parsed.provincePart(),
                stripPrefix(parsed.provincePart(), PROVINCE_PREFIX),
                parsed.districtPart(),
                stripPrefix(parsed.districtPart(), DISTRICT_PREFIX),
                parsed.wardPart(),
                stripPrefix(parsed.wardPart(), WARD_PREFIX),
                MIN_CANDIDATE_SCORE
        );
        if (matches.isEmpty()) {
            return MatchResult.empty();
        }

        List<ScoredWard> scored = matches.stream()
                .map(m -> new ScoredWard(m.getNewWardCode(), clampScore(safeScore(m.getScore())), "LEGACY_MAPPING"))
                .toList();
        return aggregateMatches(scored);
    }

    private MatchResult aggregateMatches(List<ScoredWard> rawMatches) {
        if (rawMatches.isEmpty()) {
            return MatchResult.empty();
        }
        Map<String, ScoredWard> bestByWard = new LinkedHashMap<>();
        for (ScoredWard item : rawMatches) {
            bestByWard.merge(item.wardCode(), item, (a, b) -> a.score() >= b.score() ? a : b);
        }
        List<ScoredWard> ordered = bestByWard.values().stream()
                .sorted(Comparator.comparingDouble(ScoredWard::score).reversed().thenComparing(ScoredWard::wardCode))
                .toList();

        double bestScore = ordered.get(0).score();
        long closeWardCount = ordered.stream()
                .filter(c -> c.score() >= SUGGESTED_THRESHOLD && (bestScore - c.score()) <= AMBIGUITY_MARGIN)
                .count();
        boolean ambiguous = closeWardCount >= 2;
        return new MatchResult(ordered, bestScore, ambiguous);
    }

    private MatchResult selectWinner(ParsedAddress parsed, MatchResult direct, MatchResult mapping) {
        if (mapping.candidates().isEmpty()) {
            return direct;
        }
        if (direct.candidates().isEmpty()) {
            return mapping;
        }
        if (!parsed.districtPart().isEmpty()) {
            if (mapping.ambiguousSplit() || mapping.bestScore() >= direct.bestScore() - AMBIGUITY_MARGIN) {
                return mapping;
            }
            return direct;
        }
        if (direct.bestScore() >= mapping.bestScore() && !direct.ambiguousSplit()) {
            return direct;
        }
        return mapping;
    }

    private NormalizeAddressResponse buildResponse(
            UUID addressId,
            String rawText,
            String normalizedText,
            ParsedAddress parsed,
            MatchResult result,
            boolean queueUnverified
    ) {
        List<String> wardCodes = result.candidates().stream().map(ScoredWard::wardCode).distinct().toList();
        Map<String, Ward> wardMap = new HashMap<>();
        if (!wardCodes.isEmpty()) {
            for (Ward w : wardRepository.findAllById(wardCodes)) {
                wardMap.put(w.getCode(), w);
            }
        }

        List<NormalizationCandidate> candidates = new ArrayList<>();
        for (ScoredWard scored : result.candidates()) {
            Ward w = wardMap.get(scored.wardCode());
            if (w == null) {
                continue;
            }
            Province p = w.getProvince();
            candidates.add(new NormalizationCandidate(
                    p != null ? p.getCode() : null,
                    p != null ? p.getName() : null,
                    w.getCode(),
                    w.getName(),
                    w.getAssignedHubId(),
                    w.getCenterLat(),
                    w.getCenterLng(),
                    toScoreDecimal(scored.score()),
                    scored.source()
            ));
        }

        double bestScore = candidates.isEmpty() ? 0.0 : result.bestScore();
        BigDecimal scoreDecimal = toScoreDecimal(bestScore);
        boolean ambiguous = result.ambiguousSplit() && candidates.size() >= 2;

        NormalizationStatus status;
        if (ambiguous) {
            status = queueUnverified ? NormalizationStatus.MANUAL_REVIEW_QUEUE : NormalizationStatus.SUGGESTED;
        } else if (bestScore >= VERIFIED_THRESHOLD && !candidates.isEmpty()) {
            status = NormalizationStatus.VERIFIED;
        } else if (bestScore >= SUGGESTED_THRESHOLD && !candidates.isEmpty()) {
            status = queueUnverified ? NormalizationStatus.MANUAL_REVIEW_QUEUE : NormalizationStatus.SUGGESTED;
        } else {
            status = queueUnverified ? NormalizationStatus.MANUAL_REVIEW_QUEUE : NormalizationStatus.UNRESOLVED;
        }

        NormalizationCandidate selected = (!ambiguous && bestScore >= SUGGESTED_THRESHOLD && !candidates.isEmpty())
                ? candidates.get(0)
                : null;

        String resolvedProvinceCode = selected != null ? selected.provinceCode() : commonProvinceCode(candidates);
        String resolvedProvinceName = selected != null ? selected.provinceName() : commonProvinceName(candidates, resolvedProvinceCode);

        return new NormalizeAddressResponse(
                addressId,
                rawText,
                normalizedText,
                parsed.streetDetail(),
                trimToNull(parsed.districtPart()),
                trimToNull(parsed.wardPart()),
                status,
                scoreDecimal,
                ambiguous,
                resolvedProvinceCode,
                resolvedProvinceName,
                selected != null ? selected.wardCode() : null,
                selected != null ? selected.wardName() : null,
                selected != null ? selected.assignedHubId() : null,
                selected != null ? selected.centerLat() : null,
                selected != null ? selected.centerLng() : null,
                candidates
        );
    }

    private ParsedAddress parseComponents(String normalizedText, String explicitStreet) {
        List<String> parts = Arrays.stream(PART_SEPARATOR.split(normalizedText))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toList();

        String street = "";
        String ward = "";
        String district = "";
        String province = "";

        int n = parts.size();
        if (n >= 4) {
            province = parts.get(n - 1);
            String p2 = parts.get(n - 2);
            String p3 = parts.get(n - 3);
            if (isDistrictToken(p3) && isWardToken(p2)) {
                district = p3;
                ward = p2;
            } else {
                district = p2;
                ward = p3;
            }
            street = String.join(", ", parts.subList(0, n - 3));
        } else if (n == 3) {
            province = parts.get(2);
            String mid = parts.get(1);
            String first = parts.get(0);
            if (isDistrictToken(mid) && isWardToken(first)) {
                ward = first;
                district = mid;
            } else if (isDistrictToken(mid)) {
                street = first;
                district = mid;
            } else {
                street = first;
                ward = mid;
            }
        } else if (n == 2) {
            province = parts.get(1);
            if (isDistrictToken(parts.get(0))) {
                district = parts.get(0);
            } else {
                ward = parts.get(0);
            }
        } else if (n == 1) {
            ward = parts.get(0);
        }

        String finalStreet = (explicitStreet != null && !explicitStreet.isBlank())
                ? explicitStreet.trim()
                : trimToNull(street);
        return new ParsedAddress(finalStreet, province, district, ward);
    }

    private boolean isDistrictToken(String token) {
        return DISTRICT_PREFIX.matcher(token).find();
    }

    private boolean isWardToken(String token) {
        return WARD_PREFIX.matcher(token).find();
    }

    private String stripPrefix(String value, Pattern prefixPattern) {
        if (value == null || value.isBlank()) {
            return "";
        }
        return prefixPattern.matcher(value).replaceFirst("").trim();
    }

    private String commonProvinceCode(List<NormalizationCandidate> candidates) {
        if (candidates.isEmpty()) {
            return null;
        }
        String first = candidates.get(0).provinceCode();
        if (first == null) {
            return null;
        }
        boolean allSame = candidates.stream().allMatch(c -> first.equals(c.provinceCode()));
        return allSame ? first : null;
    }

    private String commonProvinceName(List<NormalizationCandidate> candidates, String provinceCode) {
        if (provinceCode == null) {
            return null;
        }
        return candidates.stream()
                .filter(c -> provinceCode.equals(c.provinceCode()))
                .map(NormalizationCandidate::provinceName)
                .findFirst()
                .orElse(null);
    }

    private double safeScore(Double value) {
        return value != null && !value.isNaN() ? value : 0.0;
    }

    private double clampScore(double score) {
        return Math.max(0.0, Math.min(1.0, score));
    }

    private BigDecimal toScoreDecimal(double score) {
        return BigDecimal.valueOf(clampScore(score)).setScale(3, RoundingMode.HALF_UP);
    }

    private String trimToNull(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return value.trim();
    }

    private record ParsedAddress(String streetDetail, String provincePart, String districtPart, String wardPart) {
    }

    private record ScoredWard(String wardCode, double score, String source) {
    }

    private record MatchResult(List<ScoredWard> candidates, double bestScore, boolean ambiguousSplit) {
        static MatchResult empty() {
            return new MatchResult(List.of(), 0.0, false);
        }
    }
}
