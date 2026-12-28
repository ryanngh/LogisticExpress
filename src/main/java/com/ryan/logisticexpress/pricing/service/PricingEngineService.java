package com.ryan.logisticexpress.pricing.service;

import com.ryan.logisticexpress.address.dto.ProvinceResponse;
import com.ryan.logisticexpress.address.enums.Region;
import com.ryan.logisticexpress.address.service.AddressService;
import com.ryan.logisticexpress.common.exception.ConflictException;
import com.ryan.logisticexpress.common.exception.ResourceNotFoundException;
import com.ryan.logisticexpress.config.ShipmentLimitsProperties;
import com.ryan.logisticexpress.pricing.dto.*;
import com.ryan.logisticexpress.pricing.entity.RateCard;
import com.ryan.logisticexpress.pricing.entity.ServiceType;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.pricing.enums.ZoneType;
import com.ryan.logisticexpress.pricing.repository.RateCardRepository;
import com.ryan.logisticexpress.pricing.repository.ServiceTypeRepository;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

@Service
@Slf4j
public class PricingEngineService {

    public static final String CACHE_ACTIVE_RATE_CARD = "pricing:rate-cards:active";

    private static final BigDecimal INSURANCE_THRESHOLD = new BigDecimal("1000000");
    private static final BigDecimal INSURANCE_RATE = new BigDecimal("0.005");
    private static final BigDecimal ZERO_MONEY = BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);
    private static final ShipmentLimitsProperties DEFAULT_LIMITS = new ShipmentLimitsProperties();

    private final ServiceTypeRepository serviceTypeRepository;
    private final RateCardRepository rateCardRepository;
    private final AddressService addressService;
    private final CacheManager cacheManager;

    @Autowired(required = false)
    private ShipmentLimitsProperties shipmentLimitsProperties;

    public void setShipmentLimitsProperties(ShipmentLimitsProperties shipmentLimitsProperties) {
        this.shipmentLimitsProperties = shipmentLimitsProperties;
    }

    private ShipmentLimitsProperties limits() {
        return shipmentLimitsProperties != null ? shipmentLimitsProperties : DEFAULT_LIMITS;
    }

    public PricingEngineService(ServiceTypeRepository serviceTypeRepository) {
        this(serviceTypeRepository, null, null, null);
    }

    public PricingEngineService(
            ServiceTypeRepository serviceTypeRepository,
            RateCardRepository rateCardRepository,
            AddressService addressService
    ) {
        this(serviceTypeRepository, rateCardRepository, addressService, null);
    }

    @Autowired
    public PricingEngineService(
            ServiceTypeRepository serviceTypeRepository,
            RateCardRepository rateCardRepository,
            AddressService addressService,
            @Autowired(required = false) CacheManager cacheManager
    ) {
        this.serviceTypeRepository = serviceTypeRepository;
        this.rateCardRepository = rateCardRepository;
        this.addressService = addressService;
        this.cacheManager = cacheManager;
    }

    @Transactional(readOnly = true)
    public List<ServiceTypeResponse> listServiceTypes() {
        return serviceTypeRepository.findAllByOrderByCodeAsc().stream()
                .map(ServiceTypeResponse::from)
                .toList();
    }

    @Transactional(readOnly = true)
    public ServiceTypeResponse getServiceTypeById(UUID id) {
        ServiceType st = serviceTypeRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("SERVICE_TYPE_NOT_FOUND", "Service type not found: " + id));
        return ServiceTypeResponse.from(st);
    }

    @Transactional(readOnly = true)
    public ServiceType getServiceTypeEntityByCode(String code) {
        return serviceTypeRepository.findByCode(code.trim().toUpperCase())
                .orElseThrow(() -> new ResourceNotFoundException("SERVICE_TYPE_NOT_FOUND", "Service type not found: " + code));
    }

    @Transactional
    public ServiceTypeResponse createServiceType(ServiceTypeRequest request) {
        String code = request.code().trim().toUpperCase();
        if (serviceTypeRepository.existsByCode(code)) {
            throw new ConflictException("SERVICE_TYPE_EXISTS", "Service type already exists: " + code);
        }
        ServiceType st = ServiceType.builder()
                .code(code)
                .name(request.name().trim())
                .volumetricDivisor(request.volumetricDivisor())
                .slaHours(request.slaHours())
                .build();
        return ServiceTypeResponse.from(serviceTypeRepository.save(st));
    }

    @Transactional
    public ServiceTypeResponse updateServiceType(UUID id, ServiceTypeRequest request) {
        ServiceType st = serviceTypeRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("SERVICE_TYPE_NOT_FOUND", "Service type not found: " + id));
        String code = request.code().trim().toUpperCase();
        serviceTypeRepository.findByCode(code)
                .filter(existing -> !existing.getId().equals(id))
                .ifPresent(existing -> {
                    throw new ConflictException("SERVICE_TYPE_EXISTS", "Service type already exists: " + code);
                });
        st.setCode(code);
        st.setName(request.name().trim());
        st.setVolumetricDivisor(request.volumetricDivisor());
        st.setSlaHours(request.slaHours());
        return ServiceTypeResponse.from(serviceTypeRepository.save(st));
    }

    @Transactional(readOnly = true)
    public List<RateCardResponse> listRateCards() {
        return listRateCards(null, null, null);
    }

    @Transactional(readOnly = true)
    public List<RateCardResponse> listRateCards(UUID serviceTypeId, ZoneType zoneType, Boolean activeOnly) {
        return rateCardRepository.findAllByOrderByEffectiveFromDesc().stream()
                .filter(rc -> serviceTypeId == null || rc.getServiceType().getId().equals(serviceTypeId))
                .filter(rc -> zoneType == null || rc.getZoneType() == zoneType)
                .filter(rc -> activeOnly == null || activeOnly.equals(rc.getIsActive()))
                .map(RateCardResponse::from)
                .toList();
    }

    @Transactional(readOnly = true)
    public RateCard findActiveRateCard(UUID serviceTypeId, ZoneType zoneType) {
        return rateCardRepository.findByServiceTypeIdAndZoneTypeAndIsActiveTrue(serviceTypeId, zoneType)
                .orElseThrow(() -> new ResourceNotFoundException(
                        "RATE_CARD_NOT_FOUND",
                        "No active rate card for service type " + serviceTypeId + " and zone " + zoneType
                ));
    }

    @Transactional(readOnly = true)
    public RateCardResponse getActiveRateCardResponse(UUID serviceTypeId, ZoneType zoneType) {
        String key = rateCardCacheKey(serviceTypeId, zoneType);
        RateCardResponse cached = getFromCacheSafely(key);
        if (cached != null) {
            return cached;
        }
        RateCard active = findActiveRateCard(serviceTypeId, zoneType);
        RateCardResponse response = RateCardResponse.from(active);
        putInCacheSafely(key, response);
        return response;
    }

    @Transactional
    public RateCardResponse createRateCard(CreateRateCardRequest request) {
        ServiceType serviceType = serviceTypeRepository.findById(request.serviceTypeId())
                .orElseThrow(() -> new ResourceNotFoundException("SERVICE_TYPE_NOT_FOUND", "Service type not found: " + request.serviceTypeId()));

        boolean activateImmediately = request.isActive() == null || request.isActive();
        if (activateImmediately) {
            rateCardRepository.findByServiceTypeIdAndZoneTypeAndIsActiveTrue(serviceType.getId(), request.zoneType())
                    .ifPresent(existing -> {
                        existing.deactivate();
                        rateCardRepository.saveAndFlush(existing);
                    });
        }

        RateCard rc = RateCard.builder()
                .serviceType(serviceType)
                .zoneType(request.zoneType())
                .baseWeightGram(request.baseWeightGram())
                .basePrice(money(request.basePrice()))
                .stepWeightGram(request.stepWeightGram())
                .stepPrice(money(request.stepPrice()))
                .returnFeeRatio(request.returnFeeRatio() != null ? request.returnFeeRatio() : new BigDecimal("0.50"))
                .isActive(activateImmediately)
                .effectiveFrom(Instant.now())
                .build();

        RateCard saved = rateCardRepository.saveAndFlush(rc);
        if (activateImmediately) {
            evictRateCardCacheSafely(serviceType.getId(), request.zoneType());
        }
        return RateCardResponse.from(saved);
    }

    @Transactional
    public RateCardResponse activateRateCard(UUID rateCardId) {
        RateCard target = rateCardRepository.findById(rateCardId)
                .orElseThrow(() -> new ResourceNotFoundException("RATE_CARD_NOT_FOUND", "Rate card not found: " + rateCardId));

        UUID serviceTypeId = target.getServiceType().getId();
        ZoneType zoneType = target.getZoneType();

        if (Boolean.TRUE.equals(target.getIsActive())) {
            evictRateCardCacheSafely(serviceTypeId, zoneType);
            return RateCardResponse.from(target);
        }

        rateCardRepository.findByServiceTypeIdAndZoneTypeAndIsActiveTrue(serviceTypeId, zoneType)
                .filter(existing -> !existing.getId().equals(rateCardId))
                .ifPresent(existing -> {
                    existing.deactivate();
                    rateCardRepository.saveAndFlush(existing);
                });

        target.activate();
        RateCard saved = rateCardRepository.saveAndFlush(target);
        evictRateCardCacheSafely(serviceTypeId, zoneType);
        return RateCardResponse.from(saved);
    }

    @Transactional
    public RateCardResponse deactivateRateCard(UUID rateCardId) {
        RateCard target = rateCardRepository.findById(rateCardId)
                .orElseThrow(() -> new ResourceNotFoundException("RATE_CARD_NOT_FOUND", "Rate card not found: " + rateCardId));

        UUID serviceTypeId = target.getServiceType().getId();
        ZoneType zoneType = target.getZoneType();

        if (Boolean.TRUE.equals(target.getIsActive())) {
            target.deactivate();
            target = rateCardRepository.saveAndFlush(target);
        }
        evictRateCardCacheSafely(serviceTypeId, zoneType);
        return RateCardResponse.from(target);
    }

    @Transactional(readOnly = true)
    public QuoteResponse calculateQuote(QuoteRequest request) {
        ShipmentLimitsProperties cfg = limits();
        cfg.validateWeightAndDimensions(
                request.actualWeightGram(),
                request.lengthCm(),
                request.widthCm(),
                request.heightCm()
        );
        cfg.validateDeclaredValue(request.declaredValue());
        cfg.validateCodAmount(request.codAmount());

        ServiceType serviceType = getServiceTypeEntityByCode(request.serviceTypeCode());
        ProvinceResponse senderProvince = addressService.getProvinceResponse(request.senderProvinceCode());
        ProvinceResponse receiverProvince = addressService.getProvinceResponse(request.receiverProvinceCode());

        ZoneType zoneType = determineZoneType(
                senderProvince.region(),
                senderProvince.code(),
                receiverProvince.region(),
                receiverProvince.code()
        );

        RateCardResponse rateCard = getActiveRateCardResponse(serviceType.getId(), zoneType);

        int volumetric = calculateVolumetricWeight(
                request.lengthCm(),
                request.widthCm(),
                request.heightCm(),
                serviceType.getVolumetricDivisor()
        );
        int chargeableWeight = determineChargeableWeight(request.actualWeightGram(), volumetric);
        cfg.validateChargeableWeight(request.actualWeightGram(), volumetric, chargeableWeight);

        BigDecimal baseFee = calculateBaseFee(
                rateCard.baseWeightGram(),
                rateCard.basePrice(),
                rateCard.stepWeightGram(),
                rateCard.stepPrice(),
                chargeableWeight
        );
        BigDecimal insuranceFee = calculateInsuranceFee(request.declaredValue());
        BigDecimal shippingFee = calculateShippingFee(baseFee, insuranceFee);
        BigDecimal returnFee = calculateReturnFee(baseFee, rateCard.returnFeeRatio());

        FeePayer feePayer = request.feePayer() != null ? request.feePayer() : FeePayer.SENDER;
        BigDecimal amountToCollect = calculateAmountToCollect(request.codAmount(), shippingFee, feePayer);

        return new QuoteResponse(
                rateCard.id(),
                serviceType.getCode(),
                serviceType.getName(),
                zoneType,
                request.actualWeightGram(),
                volumetric,
                chargeableWeight,
                baseFee,
                insuranceFee,
                shippingFee,
                returnFee,
                feePayer,
                amountToCollect
        );
    }

    public int calculateVolumetricWeight(Integer lengthCm, Integer widthCm, Integer heightCm, int divisor) {
        if (lengthCm == null || widthCm == null || heightCm == null
                || lengthCm <= 0 || widthCm <= 0 || heightCm <= 0 || divisor <= 0) {
            return 0;
        }
        long scaledVolume = (long) lengthCm * widthCm * heightCm * 1000L;
        return Math.toIntExact((scaledVolume + divisor - 1L) / divisor);
    }

    public int determineChargeableWeight(int actualWeightGram, int volumetricWeightGram) {
        return Math.max(actualWeightGram, volumetricWeightGram);
    }

    public ZoneType determineZoneType(
            Region senderRegion,
            String senderProvinceCode,
            Region receiverRegion,
            String receiverProvinceCode
    ) {
        if (senderProvinceCode.trim().equalsIgnoreCase(receiverProvinceCode.trim())) {
            return ZoneType.INTRA_PROVINCE;
        }
        if (senderRegion == receiverRegion) {
            return ZoneType.SAME_REGION;
        }
        return ZoneType.INTER_REGION;
    }

    public BigDecimal calculateBaseFee(RateCard rateCard, int chargeableWeightGram) {
        return calculateBaseFee(
                rateCard.getBaseWeightGram(),
                rateCard.getBasePrice(),
                rateCard.getStepWeightGram(),
                rateCard.getStepPrice(),
                chargeableWeightGram
        );
    }

    private BigDecimal calculateBaseFee(
            int baseWeightGram,
            BigDecimal rawBasePrice,
            int stepWeightGram,
            BigDecimal stepPrice,
            int chargeableWeightGram
    ) {
        BigDecimal basePrice = money(rawBasePrice);
        int excess = Math.max(0, chargeableWeightGram - baseWeightGram);
        if (excess <= 0) {
            return basePrice;
        }
        long stepWeight = stepWeightGram;
        long steps = ((long) excess + stepWeight - 1L) / stepWeight;
        return money(basePrice.add(stepPrice.multiply(BigDecimal.valueOf(steps))));
    }

    public BigDecimal calculateInsuranceFee(BigDecimal declaredValue) {
        if (declaredValue == null || declaredValue.compareTo(INSURANCE_THRESHOLD) <= 0) {
            return ZERO_MONEY;
        }
        return money(declaredValue.multiply(INSURANCE_RATE));
    }

    public BigDecimal calculateShippingFee(BigDecimal baseFee, BigDecimal insuranceFee) {
        return money(baseFee.add(insuranceFee != null ? insuranceFee : ZERO_MONEY));
    }

    public BigDecimal calculateReturnFee(BigDecimal baseFee, BigDecimal returnFeeRatio) {
        BigDecimal ratio = returnFeeRatio != null ? returnFeeRatio : new BigDecimal("0.50");
        return money(baseFee.multiply(ratio));
    }

    public BigDecimal calculateAmountToCollect(BigDecimal codAmount, BigDecimal shippingFee, FeePayer feePayer) {
        BigDecimal cod = codAmount != null ? money(codAmount) : ZERO_MONEY;
        BigDecimal ship = shippingFee != null ? money(shippingFee) : ZERO_MONEY;
        if (feePayer == FeePayer.RECEIVER) {
            return money(cod.add(ship));
        }
        return cod;
    }

    private String rateCardCacheKey(UUID serviceTypeId, ZoneType zoneType) {
        return serviceTypeId + ":" + zoneType.name();
    }

    private RateCardResponse getFromCacheSafely(String key) {
        if (cacheManager == null) {
            return null;
        }
        try {
            Cache cache = cacheManager.getCache(CACHE_ACTIVE_RATE_CARD);
            return cache != null ? cache.get(key, RateCardResponse.class) : null;
        } catch (RuntimeException ex) {
            log.warn("Rate card cache GET failed for key='{}'. Falling back to PostgreSQL. Error: {}", key, ex.getMessage());
            return null;
        }
    }

    private void putInCacheSafely(String key, RateCardResponse value) {
        if (cacheManager == null) {
            return;
        }
        try {
            Cache cache = cacheManager.getCache(CACHE_ACTIVE_RATE_CARD);
            if (cache != null) {
                cache.put(key, value);
            }
        } catch (RuntimeException ex) {
            log.warn("Rate card cache PUT failed for key='{}'. Continuing without cache. Error: {}", key, ex.getMessage());
        }
    }

    private void evictRateCardCacheSafely(UUID serviceTypeId, ZoneType zoneType) {
        if (cacheManager == null) {
            return;
        }
        String key = rateCardCacheKey(serviceTypeId, zoneType);
        try {
            Cache cache = cacheManager.getCache(CACHE_ACTIVE_RATE_CARD);
            if (cache != null) {
                cache.evict(key);
            }
        } catch (RuntimeException ex) {
            log.warn("Rate card cache EVICT failed for key='{}'. Continuing without cache. Error: {}", key, ex.getMessage());
        }
    }

    private BigDecimal money(BigDecimal value) {
        return value.setScale(0, RoundingMode.HALF_UP).setScale(2, RoundingMode.UNNECESSARY);
    }
}
