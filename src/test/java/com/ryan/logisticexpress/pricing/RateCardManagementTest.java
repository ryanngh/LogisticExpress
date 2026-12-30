package com.ryan.logisticexpress.pricing;

import com.ryan.logisticexpress.address.service.AddressService;
import com.ryan.logisticexpress.pricing.dto.CreateRateCardRequest;
import com.ryan.logisticexpress.pricing.dto.RateCardResponse;
import com.ryan.logisticexpress.pricing.entity.RateCard;
import com.ryan.logisticexpress.pricing.entity.ServiceType;
import com.ryan.logisticexpress.pricing.enums.ZoneType;
import com.ryan.logisticexpress.pricing.repository.RateCardRepository;
import com.ryan.logisticexpress.pricing.repository.ServiceTypeRepository;
import com.ryan.logisticexpress.pricing.service.PricingEngineService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class RateCardManagementTest {

    private ServiceTypeRepository serviceTypeRepository;
    private RateCardRepository rateCardRepository;
    private AddressService addressService;
    private CacheManager cacheManager;
    private Cache cache;
    private PricingEngineService pricingEngineService;

    private ServiceType standard;

    @BeforeEach
    void setUp() {
        serviceTypeRepository = mock(ServiceTypeRepository.class);
        rateCardRepository = mock(RateCardRepository.class);
        addressService = mock(AddressService.class);
        cacheManager = mock(CacheManager.class);
        cache = mock(Cache.class);
        when(cacheManager.getCache(PricingEngineService.CACHE_ACTIVE_RATE_CARD)).thenReturn(cache);

        pricingEngineService = new PricingEngineService(
                serviceTypeRepository,
                rateCardRepository,
                addressService,
                cacheManager
        );

        standard = ServiceType.builder()
                .id(UUID.randomUUID())
                .code("STANDARD")
                .name("Standard")
                .volumetricDivisor(6000)
                .slaHours(48)
                .build();
    }

    @Test
    void createRateCard_active_deactivatesPreviousInsertsNewAndEvictsCache() {
        RateCard oldCard = RateCard.builder()
                .id(UUID.randomUUID())
                .serviceType(standard)
                .zoneType(ZoneType.INTRA_PROVINCE)
                .baseWeightGram(1000)
                .basePrice(new BigDecimal("20000.00"))
                .stepWeightGram(500)
                .stepPrice(new BigDecimal("5000.00"))
                .returnFeeRatio(new BigDecimal("0.50"))
                .isActive(true)
                .effectiveFrom(Instant.now().minusSeconds(3600))
                .build();

        when(serviceTypeRepository.findById(standard.getId())).thenReturn(Optional.of(standard));
        when(rateCardRepository.findByServiceTypeIdAndZoneTypeAndIsActiveTrue(standard.getId(), ZoneType.INTRA_PROVINCE))
                .thenReturn(Optional.of(oldCard));
        when(rateCardRepository.saveAndFlush(any(RateCard.class))).thenAnswer(inv -> inv.getArgument(0));

        RateCardResponse created = pricingEngineService.createRateCard(new CreateRateCardRequest(
                standard.getId(),
                ZoneType.INTRA_PROVINCE,
                1000,
                new BigDecimal("22000"),
                500,
                new BigDecimal("5500"),
                new BigDecimal("0.50"),
                true
        ));

        assertFalse(oldCard.getIsActive());
        assertTrue(created.isActive());
        assertEquals(new BigDecimal("22000.00"), created.basePrice());
        assertNotNull(created.effectiveFrom());
        verify(cache).evict(standard.getId() + ":INTRA_PROVINCE");
    }

    @Test
    void createRateCard_inactive_leavesCurrentActiveUntouchedAndDoesNotEvict() {
        when(serviceTypeRepository.findById(standard.getId())).thenReturn(Optional.of(standard));
        when(rateCardRepository.saveAndFlush(any(RateCard.class))).thenAnswer(inv -> inv.getArgument(0));

        RateCardResponse draft = pricingEngineService.createRateCard(new CreateRateCardRequest(
                standard.getId(),
                ZoneType.SAME_REGION,
                1000,
                new BigDecimal("28000"),
                500,
                new BigDecimal("6000"),
                new BigDecimal("0.50"),
                false
        ));

        assertFalse(draft.isActive());
        verify(rateCardRepository, never()).findByServiceTypeIdAndZoneTypeAndIsActiveTrue(any(), any());
        verify(cache, never()).evict(any());
    }

    @Test
    void activateAndDeactivateRateCard_swapsActiveFlagAndEvictsCache() {
        RateCard currentActive = RateCard.builder()
                .id(UUID.randomUUID())
                .serviceType(standard)
                .zoneType(ZoneType.INTER_REGION)
                .baseWeightGram(1000)
                .basePrice(new BigDecimal("35000.00"))
                .stepWeightGram(500)
                .stepPrice(new BigDecimal("7000.00"))
                .returnFeeRatio(new BigDecimal("0.50"))
                .isActive(true)
                .effectiveFrom(Instant.now().minusSeconds(7200))
                .build();
        RateCard standby = RateCard.builder()
                .id(UUID.randomUUID())
                .serviceType(standard)
                .zoneType(ZoneType.INTER_REGION)
                .baseWeightGram(1000)
                .basePrice(new BigDecimal("40000.00"))
                .stepWeightGram(500)
                .stepPrice(new BigDecimal("8000.00"))
                .returnFeeRatio(new BigDecimal("0.50"))
                .isActive(false)
                .effectiveFrom(Instant.now())
                .build();

        when(rateCardRepository.findById(standby.getId())).thenReturn(Optional.of(standby));
        when(rateCardRepository.findByServiceTypeIdAndZoneTypeAndIsActiveTrue(standard.getId(), ZoneType.INTER_REGION))
                .thenReturn(Optional.of(currentActive));
        when(rateCardRepository.saveAndFlush(any(RateCard.class))).thenAnswer(inv -> inv.getArgument(0));

        RateCardResponse activated = pricingEngineService.activateRateCard(standby.getId());
        assertFalse(currentActive.getIsActive());
        assertTrue(activated.isActive());
        verify(cache, times(1)).evict(standard.getId() + ":INTER_REGION");

        RateCardResponse deactivated = pricingEngineService.deactivateRateCard(standby.getId());
        assertFalse(deactivated.isActive());
        verify(cache, times(2)).evict(standard.getId() + ":INTER_REGION");
    }

    @Test
    void getActiveRateCardResponse_usesCacheAndFallsBackToDbWhenRedisThrows() {
        String cacheKey = standard.getId() + ":INTRA_PROVINCE";
        RateCardResponse cachedDto = new RateCardResponse(
                UUID.randomUUID(),
                standard.getId(),
                "STANDARD",
                "Standard",
                ZoneType.INTRA_PROVINCE,
                1000,
                new BigDecimal("20000.00"),
                500,
                new BigDecimal("5000.00"),
                new BigDecimal("0.50"),
                true,
                Instant.now()
        );

        // Cache hit skips repository
        when(cache.get(cacheKey, RateCardResponse.class)).thenReturn(cachedDto);
        RateCardResponse hit = pricingEngineService.getActiveRateCardResponse(standard.getId(), ZoneType.INTRA_PROVINCE);
        assertEquals(cachedDto.id(), hit.id());
        verify(rateCardRepository, never()).findByServiceTypeIdAndZoneTypeAndIsActiveTrue(any(), any());

        // Redis failure safely falls back to PostgreSQL
        RateCard dbCard = RateCard.builder()
                .id(UUID.randomUUID())
                .serviceType(standard)
                .zoneType(ZoneType.INTRA_PROVINCE)
                .baseWeightGram(1000)
                .basePrice(new BigDecimal("21000.00"))
                .stepWeightGram(500)
                .stepPrice(new BigDecimal("5000.00"))
                .returnFeeRatio(new BigDecimal("0.50"))
                .isActive(true)
                .effectiveFrom(Instant.now())
                .build();
        when(cache.get(eq(cacheKey), eq(RateCardResponse.class))).thenThrow(new RuntimeException("Redis down"));
        when(rateCardRepository.findByServiceTypeIdAndZoneTypeAndIsActiveTrue(standard.getId(), ZoneType.INTRA_PROVINCE))
                .thenReturn(Optional.of(dbCard));

        RateCardResponse fallback = pricingEngineService.getActiveRateCardResponse(standard.getId(), ZoneType.INTRA_PROVINCE);
        assertEquals(dbCard.getId(), fallback.id());
        assertEquals(new BigDecimal("21000.00"), fallback.basePrice());
    }
}
