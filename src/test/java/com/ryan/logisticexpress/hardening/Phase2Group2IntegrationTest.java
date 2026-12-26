package com.ryan.logisticexpress.hardening;

import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.address.entity.Province;
import com.ryan.logisticexpress.address.entity.Ward;
import com.ryan.logisticexpress.address.enums.NormalizationStatus;
import com.ryan.logisticexpress.address.enums.Region;
import com.ryan.logisticexpress.address.repository.AddressRepository;
import com.ryan.logisticexpress.address.repository.ProvinceRepository;
import com.ryan.logisticexpress.address.repository.WardRepository;
import com.ryan.logisticexpress.analytics.dto.AnalyticsDtos.AnalyticsOverviewResponse;
import com.ryan.logisticexpress.analytics.service.KpiDashboardService;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import com.ryan.logisticexpress.hub.repository.HubRepository;
import com.ryan.logisticexpress.pricing.dto.CreateRateCardRequest;
import com.ryan.logisticexpress.pricing.dto.RateCardResponse;
import com.ryan.logisticexpress.pricing.entity.RateCard;
import com.ryan.logisticexpress.pricing.entity.ServiceType;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.pricing.enums.ZoneType;
import com.ryan.logisticexpress.pricing.repository.RateCardRepository;
import com.ryan.logisticexpress.pricing.repository.ServiceTypeRepository;
import com.ryan.logisticexpress.pricing.service.PricingEngineService;
import com.ryan.logisticexpress.shipment.dto.ShipmentDetailResponse;
import com.ryan.logisticexpress.shipment.dto.ShipmentResponse;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.repository.ShipmentRepository;
import com.ryan.logisticexpress.shipment.service.ShipmentService;
import com.ryan.logisticexpress.user.entity.ShopProfile;
import com.ryan.logisticexpress.user.entity.StaffProfile;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.enums.Status;
import com.ryan.logisticexpress.user.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
class Phase2Group2IntegrationTest {

    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

    @Autowired private ProvinceRepository provinceRepository;
    @Autowired private WardRepository wardRepository;
    @Autowired private AddressRepository addressRepository;
    @Autowired private HubRepository hubRepository;
    @Autowired private ServiceTypeRepository serviceTypeRepository;
    @Autowired private RateCardRepository rateCardRepository;
    @Autowired private PricingEngineService pricingEngineService;
    @Autowired private UserRepository userRepository;
    @Autowired private ShipmentRepository shipmentRepository;
    @Autowired private ShipmentService shipmentService;
    @Autowired private KpiDashboardService kpiDashboardService;

    @Test
    void a3_slaStatusComputationFilterAndDashboardCounts_areConsistent() {
        Instant now = Instant.now();
        assertEquals("ON_TRACK", ShipmentResponse.computeSlaStatus(ShipmentStatus.AT_ORIGIN_HUB, now.plus(Duration.ofHours(6)), now));
        assertEquals("AT_RISK", ShipmentResponse.computeSlaStatus(ShipmentStatus.AT_ORIGIN_HUB, now.plus(Duration.ofHours(2)), now));
        assertEquals("OVERDUE", ShipmentResponse.computeSlaStatus(ShipmentStatus.AT_ORIGIN_HUB, now.minus(Duration.ofMinutes(15)), now));
        assertEquals("COMPLETED", ShipmentResponse.computeSlaStatus(ShipmentStatus.DELIVERED, now.minus(Duration.ofHours(5)), now));
        assertEquals("COMPLETED", ShipmentResponse.computeSlaStatus(ShipmentStatus.RETURNED, now.minus(Duration.ofHours(5)), now));
        assertEquals("CANCELLED", ShipmentResponse.computeSlaStatus(ShipmentStatus.CANCELLED, now.minus(Duration.ofHours(5)), now));

        Fixture f = createFixture("p2a3");
        Shipment onTrack = saveWithSla(f, ShipmentStatus.AT_ORIGIN_HUB, now.plus(Duration.ofHours(10)));
        Shipment atRisk = saveWithSla(f, ShipmentStatus.OUT_FOR_DELIVERY, now.plus(Duration.ofHours(2)));
        Shipment overdue = saveWithSla(f, ShipmentStatus.IN_LINEHAUL, now.minus(Duration.ofHours(3)));
        saveWithSla(f, ShipmentStatus.DELIVERED, now.minus(Duration.ofHours(3)));
        saveWithSla(f, ShipmentStatus.CANCELLED, now.minus(Duration.ofHours(3)));

        Page<ShipmentResponse> overduePage = shipmentService.searchOpsShipments(
                f.dispatcher.getId(), f.hub.getId(), null, null, "OVERDUE", null, null, null, PageRequest.of(0, 20));
        Page<ShipmentResponse> atRiskPage = shipmentService.searchOpsShipments(
                f.dispatcher.getId(), f.hub.getId(), null, null, "AT_RISK", null, null, null, PageRequest.of(0, 20));
        Page<ShipmentResponse> onTrackPage = shipmentService.searchOpsShipments(
                f.dispatcher.getId(), f.hub.getId(), null, null, "ON_TRACK", null, null, null, PageRequest.of(0, 20));

        assertEquals(1, overduePage.getTotalElements());
        assertEquals(overdue.getId(), overduePage.getContent().get(0).id());
        assertEquals(1, atRiskPage.getTotalElements());
        assertEquals(atRisk.getId(), atRiskPage.getContent().get(0).id());
        assertEquals(1, onTrackPage.getTotalElements());
        assertEquals(onTrack.getId(), onTrackPage.getContent().get(0).id());

        LocalDate today = LocalDate.now(VN_ZONE);
        AnalyticsOverviewResponse overview = kpiDashboardService.getOverview(today, today, f.hub.getId(), null);
        assertEquals(1L, overview.kpi().slaOverdue());
        assertEquals(1L, overview.kpi().slaAtRisk());
        assertEquals(1L, overview.kpi().slaOnTrack());
    }

    @Test
    void a1_detailEndpointsProvideBarcodeAndQrForThermalLabel() {
        Fixture f = createFixture("p2a1");
        Shipment sh = saveWithSla(f, ShipmentStatus.CREATED, Instant.now().plus(Duration.ofHours(24)));

        ShipmentDetailResponse opsDetail = shipmentService.getShipmentDetail(sh.getTrackingCode(), f.dispatcher.getId(), true);
        assertNotNull(opsDetail.barcodeBase64());
        assertFalse(opsDetail.barcodeBase64().isBlank());
        assertNotNull(opsDetail.qrCodeBase64());
        assertFalse(opsDetail.qrCodeBase64().isBlank());

        ShipmentDetailResponse shopDetail = shipmentService.getShipmentDetail(sh.getTrackingCode(), f.shop.getId(), false);
        assertNotNull(shopDetail.barcodeBase64());
        assertFalse(shopDetail.barcodeBase64().isBlank());
        assertNotNull(shopDetail.qrCodeBase64());
        assertFalse(shopDetail.qrCodeBase64().isBlank());
    }

    private Fixture createFixture(String baseTag) {
        String tag = baseTag + UUID.randomUUID().toString().replace("-", "").substring(0, 4);
        String pCode = "P" + tag.substring(tag.length() - 4).toUpperCase();
        Province p = provinceRepository.saveAndFlush(Province.builder().code(pCode).name("Prov " + tag).region(Region.SOUTH).build());
        Ward w = wardRepository.saveAndFlush(Ward.builder().code("W" + pCode).province(p).name("Ward " + tag).build());
        Address addr = addressRepository.saveAndFlush(Address.builder().rawText("1 Test St").streetDetail("1 Test St")
                .province(p).ward(w).lat(new BigDecimal("10.776889")).lng(new BigDecimal("106.700806"))
                .matchScore(new BigDecimal("1.000")).normalizationStatus(NormalizationStatus.VERIFIED).build());
        Hub hub = hubRepository.saveAndFlush(Hub.builder().code("H_" + tag.toUpperCase()).name("Hub " + tag)
                .level(HubLevel.LOCAL_POST_OFFICE).addressId(addr.getId())
                .lat(new BigDecimal("10.776889")).lng(new BigDecimal("106.700806")).build());
        ServiceType st = serviceTypeRepository.findByCode("STANDARD")
                .orElseGet(() -> serviceTypeRepository.saveAndFlush(ServiceType.builder()
                        .code("STANDARD").name("Standard").volumetricDivisor(6000).slaHours(48).build()));
        RateCardResponse rcRes = pricingEngineService.createRateCard(new CreateRateCardRequest(
                st.getId(), ZoneType.INTRA_PROVINCE, 1000, new BigDecimal("20000.00"), 500, new BigDecimal("5000.00"), new BigDecimal("0.50"), true
        ));
        RateCard rc = rateCardRepository.findById(rcRes.id()).orElseThrow();
        User shop = User.builder().username("shp_" + tag).email("shp_" + tag + "@express.vn").status(Status.ACTIVE).roles(Set.of(Role.ROLE_SHOP)).build();
        shop.setShopProfile(ShopProfile.builder().user(shop).shopName("Shop " + tag).debtBalance(BigDecimal.ZERO).build());
        shop = userRepository.saveAndFlush(shop);
        User disp = User.builder().username("dsp_" + tag).email("dsp_" + tag + "@express.vn").status(Status.ACTIVE).roles(Set.of(Role.ROLE_DISPATCHER)).build();
        disp.setStaffProfile(StaffProfile.builder().user(disp).hubId(hub.getId()).employeeCode("D" + tag.toUpperCase())
                .maxCapacityGram(50000).maxOrdersPerShift(35).build());
        disp = userRepository.saveAndFlush(disp);
        return new Fixture(hub, addr, st, rc, shop, disp);
    }

    private Shipment saveWithSla(Fixture f, ShipmentStatus status, Instant slaDeadline) {
        String code = "S2" + UUID.randomUUID().toString().replace("-", "").substring(0, 12).toUpperCase();
        return shipmentRepository.saveAndFlush(Shipment.builder()
                .trackingCode(code).shop(f.shop).serviceType(f.serviceType).rateCard(f.rateCard)
                .currentStatus(status).originHub(f.hub).destHub(f.hub).currentHub(f.hub)
                .senderName("Sender").senderPhone("0901234567").pickupAddress(f.addr)
                .receiverName("Receiver").receiverPhone("0909876543").deliveryAddress(f.addr)
                .actualWeightGram(1000).chargeableWeightGram(1000)
                .declaredValue(BigDecimal.ZERO).codAmount(new BigDecimal("150000.00"))
                .baseFee(new BigDecimal("20000.00")).shippingFee(new BigDecimal("20000.00"))
                .insuranceFee(BigDecimal.ZERO).returnFee(new BigDecimal("10000.00"))
                .feePayer(FeePayer.SENDER).amountToCollect(new BigDecimal("150000.00"))
                .slaDeadline(slaDeadline)
                .build());
    }

    private record Fixture(Hub hub, Address addr, ServiceType serviceType, RateCard rateCard, User shop, User dispatcher) {
    }
}
