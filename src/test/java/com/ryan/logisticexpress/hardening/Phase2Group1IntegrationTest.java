package com.ryan.logisticexpress.hardening;

import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.address.entity.Province;
import com.ryan.logisticexpress.address.entity.Ward;
import com.ryan.logisticexpress.address.enums.NormalizationStatus;
import com.ryan.logisticexpress.address.enums.Region;
import com.ryan.logisticexpress.address.repository.AddressRepository;
import com.ryan.logisticexpress.address.repository.ProvinceRepository;
import com.ryan.logisticexpress.address.repository.WardRepository;
import com.ryan.logisticexpress.cod.dto.CodDtos.ShiftHandoverResponse;
import com.ryan.logisticexpress.cod.entity.ShiftHandover;
import com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus;
import com.ryan.logisticexpress.cod.enums.ShortageRecoveryStatus;
import com.ryan.logisticexpress.cod.repository.ShiftHandoverRepository;
import com.ryan.logisticexpress.cod.service.CodLedgerService;
import com.ryan.logisticexpress.common.exception.ConflictException;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
import com.ryan.logisticexpress.dispatch.dto.DispatchDtos.AssignRouteRequest;
import com.ryan.logisticexpress.dispatch.dto.DispatchDtos.ShipperDispatchLoadResponse;
import com.ryan.logisticexpress.dispatch.service.DispatchService;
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
import com.ryan.logisticexpress.shipment.dto.ShipmentResponse;
import com.ryan.logisticexpress.shipment.dto.ShopActionDtos.RescueActionType;
import com.ryan.logisticexpress.shipment.dto.ShopActionDtos.RescueShipmentRequest;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.repository.ShipmentRepository;
import com.ryan.logisticexpress.shipment.service.ShipmentRescueService;
import com.ryan.logisticexpress.shipment.service.ShipmentStateMachine;
import com.ryan.logisticexpress.user.entity.ShopProfile;
import com.ryan.logisticexpress.user.entity.StaffProfile;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.FinanceScope;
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
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
class Phase2Group1IntegrationTest {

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
    @Autowired private ShiftHandoverRepository shiftHandoverRepository;
    @Autowired private ShipmentStateMachine shipmentStateMachine;
    @Autowired private ShipmentRescueService shipmentRescueService;
    @Autowired private DispatchService dispatchService;
    @Autowired private CodLedgerService codLedgerService;

    @Test
    void a4_shipperDispatchLoad_tracksActiveLoadOpenHandoverAndEnforcesHubScope() {
        Fixture f = createFixture("p2a4");
        LocalDate today = LocalDate.now(VN_ZONE);

        Shipment sh1 = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.AT_DEST_HUB, 2000);
        dispatchService.assignManualRoute(
                new AssignRouteRequest(f.shipperA.getId(), List.of(sh1.getId()), f.hubA.getId(), today, "route1"),
                f.dispatcherA.getId()
        );

        List<ShipperDispatchLoadResponse> loads = dispatchService.listShipperDispatchLoads(f.hubA.getId(), today, f.dispatcherA.getId());
        assertEquals(1, loads.size());
        ShipperDispatchLoadResponse load = loads.get(0);
        assertEquals(1, load.currentOrders());
        assertEquals(2000, load.currentWeightGram());
        assertEquals(5000, load.maxCapacityGram());
        assertEquals(5, load.maxOrdersPerShift());
        assertFalse(load.hasOpenHandover());
        assertTrue(load.eligible());

        // Cross-hub access must fail with ForbiddenException
        assertThrows(ForbiddenException.class,
                () -> dispatchService.listShipperDispatchLoads(f.hubA.getId(), today, f.dispatcherB.getId()));

        // Open handover flips hasOpenHandover=true and eligible=false
        shiftHandoverRepository.saveAndFlush(ShiftHandover.builder()
                .shipper(f.shipperA)
                .hub(f.hubA)
                .shiftDate(today)
                .totalCodExpected(new BigDecimal("100000.00"))
                .totalCodRemitted(BigDecimal.ZERO)
                .status(ShiftHandoverStatus.OPEN)
                .build());

        ShipperDispatchLoadResponse loadAfterOpen = dispatchService
                .listShipperDispatchLoads(f.hubA.getId(), today, f.dispatcherA.getId()).get(0);
        assertTrue(loadAfterOpen.hasOpenHandover());
        assertFalse(loadAfterOpen.eligible());
    }

    @Test
    void a5_rescueWindow_stampsDeadlineRejectsExpiredRedeliveryAndHandlesRace() {
        Fixture f = createFixture("p2a5");

        // Enter ON_HOLD_FOR_RETURN via state machine REFUSED
        Shipment sh = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.OUT_FOR_DELIVERY, 1000);
        shipmentStateMachine.validateAndTransition(
                sh, ShipmentStatus.REFUSED, f.shipperA, "RECEIVER_REFUSED", "Refused", f.hubA, null, null
        );
        Shipment reloaded = shipmentRepository.findById(sh.getId()).orElseThrow();
        assertEquals(ShipmentStatus.ON_HOLD_FOR_RETURN, reloaded.getCurrentStatus());
        assertNotNull(reloaded.getOnHoldAt());
        assertNotNull(reloaded.getRescueDeadline());
        assertEquals(Duration.ofHours(24).getSeconds(), Duration.between(reloaded.getOnHoldAt(), reloaded.getRescueDeadline()).getSeconds());

        // Expire deadline -> REDELIVER_FINAL rejected with RESCUE_WINDOW_EXPIRED
        reloaded.markOnHoldForReturn(Instant.now().minus(Duration.ofHours(25)), Instant.now().minus(Duration.ofHours(1)));
        shipmentRepository.saveAndFlush(reloaded);

        ConflictException expiredEx = assertThrows(ConflictException.class, () ->
                shipmentRescueService.rescueShipment(
                        reloaded.getId(),
                        new RescueShipmentRequest(RescueActionType.REDELIVER_FINAL, null, null, "Try after expiry"),
                        f.dispatcherA.getId(),
                        true
                ));
        assertEquals("RESCUE_WINDOW_EXPIRED", expiredEx.getErrorCode());

        // CONFIRM_RETURN is still allowed after expiry
        ShipmentResponse returned = shipmentRescueService.rescueShipment(
                reloaded.getId(),
                new RescueShipmentRequest(RescueActionType.CONFIRM_RETURN, null, null, "Confirm return"),
                f.dispatcherA.getId(),
                true
        );
        assertEquals(ShipmentStatus.RETURN_INITIATED, returned.currentStatus());

        // Concurrency race: active ON_HOLD_FOR_RETURN -> simultaneous REDELIVER_FINAL & CONFIRM_RETURN
        Shipment raceShip = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.OUT_FOR_DELIVERY, 1000);
        shipmentStateMachine.validateAndTransition(
                raceShip, ShipmentStatus.REFUSED, f.shipperA, "RECEIVER_REFUSED", "Refused", f.hubA, null, null
        );
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger successCount = new AtomicInteger(0);
        AtomicInteger failCount = new AtomicInteger(0);
        try {
            Future<?> f1 = pool.submit(() -> {
                ready.countDown();
                try {
                    start.await();
                    shipmentRescueService.rescueShipment(
                            raceShip.getId(),
                            new RescueShipmentRequest(RescueActionType.REDELIVER_FINAL, null, null, "Redeliver"),
                            f.shop.getId(), false
                    );
                    successCount.incrementAndGet();
                } catch (Exception ex) {
                    failCount.incrementAndGet();
                }
            });
            Future<?> f2 = pool.submit(() -> {
                ready.countDown();
                try {
                    start.await();
                    shipmentRescueService.rescueShipment(
                            raceShip.getId(),
                            new RescueShipmentRequest(RescueActionType.CONFIRM_RETURN, null, null, "Return"),
                            f.dispatcherA.getId(), true
                    );
                    successCount.incrementAndGet();
                } catch (Exception ex) {
                    failCount.incrementAndGet();
                }
            });
            ready.await();
            start.countDown();
            f1.get();
            f2.get();
        } catch (Exception e) {
            fail("Unexpected race exception: " + e.getMessage());
        } finally {
            pool.shutdownNow();
        }
        assertEquals(1, successCount.get());
        assertEquals(1, failCount.get());
    }

    @Test
    void b5_recoveryFilter_returnsExactSubsetsAndEnforcesHubScope() {
        Fixture f = createFixture("p2b5");
        LocalDate today = LocalDate.now(VN_ZONE);

        ShiftHandover pending = shiftHandoverRepository.saveAndFlush(ShiftHandover.builder()
                .shipper(f.shipperA).hub(f.hubA).shiftDate(today)
                .receivedByStaff(f.hubAccA).confirmedAt(Instant.now())
                .totalCodExpected(new BigDecimal("200000.00")).totalCodRemitted(new BigDecimal("100000.00"))
                .recoveredAmount(BigDecimal.ZERO).recoveryStatus(ShortageRecoveryStatus.PENDING_RECOVERY)
                .status(ShiftHandoverStatus.DISCREPANCY).discrepancyReason("Short").build());
        ShiftHandover partial = shiftHandoverRepository.saveAndFlush(ShiftHandover.builder()
                .shipper(f.shipperA).hub(f.hubA).shiftDate(today)
                .receivedByStaff(f.hubAccA).confirmedAt(Instant.now())
                .totalCodExpected(new BigDecimal("200000.00")).totalCodRemitted(new BigDecimal("100000.00"))
                .recoveredAmount(new BigDecimal("40000.00")).recoveryStatus(ShortageRecoveryStatus.PENDING_RECOVERY)
                .status(ShiftHandoverStatus.DISCREPANCY).discrepancyReason("Partial").build());
        ShiftHandover recovered = shiftHandoverRepository.saveAndFlush(ShiftHandover.builder()
                .shipper(f.shipperA).hub(f.hubA).shiftDate(today)
                .receivedByStaff(f.hubAccA).confirmedAt(Instant.now())
                .totalCodExpected(new BigDecimal("200000.00")).totalCodRemitted(new BigDecimal("100000.00"))
                .recoveredAmount(new BigDecimal("100000.00")).recoveryStatus(ShortageRecoveryStatus.RECOVERED)
                .status(ShiftHandoverStatus.DISCREPANCY).discrepancyReason("Recovered").build());
        ShiftHandover overage = shiftHandoverRepository.saveAndFlush(ShiftHandover.builder()
                .shipper(f.shipperA).hub(f.hubA).shiftDate(today)
                .receivedByStaff(f.hubAccA).confirmedAt(Instant.now())
                .totalCodExpected(new BigDecimal("200000.00")).totalCodRemitted(new BigDecimal("250000.00"))
                .recoveredAmount(BigDecimal.ZERO).recoveryStatus(ShortageRecoveryStatus.NONE)
                .status(ShiftHandoverStatus.DISCREPANCY).discrepancyReason("Over").build());

        PageRequest pr = PageRequest.of(0, 50);
        Page<ShiftHandoverResponse> pPending = codLedgerService.listHandoversForOps(f.hubA.getId(), null, null, "PENDING_RECOVERY", null, f.hubAccA.getId(), pr);
        Page<ShiftHandoverResponse> pPartial = codLedgerService.listHandoversForOps(f.hubA.getId(), null, null, "PARTIAL_RECOVERY", null, f.hubAccA.getId(), pr);
        Page<ShiftHandoverResponse> pRecovered = codLedgerService.listHandoversForOps(f.hubA.getId(), null, null, "RECOVERED", null, f.hubAccA.getId(), pr);
        Page<ShiftHandoverResponse> pOverage = codLedgerService.listHandoversForOps(f.hubA.getId(), null, null, "OVERAGE", null, f.hubAccA.getId(), pr);

        assertEquals(List.of(pending.getId()), pPending.stream().map(ShiftHandoverResponse::id).toList());
        assertEquals(List.of(partial.getId()), pPartial.stream().map(ShiftHandoverResponse::id).toList());
        assertEquals(List.of(recovered.getId()), pRecovered.stream().map(ShiftHandoverResponse::id).toList());
        assertEquals(List.of(overage.getId()), pOverage.stream().map(ShiftHandoverResponse::id).toList());

        assertThrows(ForbiddenException.class, () ->
                codLedgerService.listHandoversForOps(f.hubA.getId(), null, null, "PENDING_RECOVERY", null, f.hubAccB.getId(), pr));
    }

    private Fixture createFixture(String baseTag) {
        String tag = baseTag + UUID.randomUUID().toString().replace("-", "").substring(0, 4);
        String pCodeA = "P" + tag.substring(tag.length() - 4).toUpperCase() + "A";
        String pCodeB = "P" + tag.substring(tag.length() - 4).toUpperCase() + "B";
        Province pA = provinceRepository.saveAndFlush(Province.builder().code(pCodeA).name("Prov A " + tag).region(Region.SOUTH).build());
        Province pB = provinceRepository.saveAndFlush(Province.builder().code(pCodeB).name("Prov B " + tag).region(Region.NORTH).build());
        Ward wA = wardRepository.saveAndFlush(Ward.builder().code("W" + pCodeA).province(pA).name("Ward A " + tag).build());
        Ward wB = wardRepository.saveAndFlush(Ward.builder().code("W" + pCodeB).province(pB).name("Ward B " + tag).build());

        Address addrA = addressRepository.saveAndFlush(Address.builder().rawText("123 A St").streetDetail("123 A St")
                .province(pA).ward(wA).lat(new BigDecimal("10.776889")).lng(new BigDecimal("106.700806"))
                .matchScore(new BigDecimal("1.000")).normalizationStatus(NormalizationStatus.VERIFIED).build());
        Address addrB = addressRepository.saveAndFlush(Address.builder().rawText("456 B St").streetDetail("456 B St")
                .province(pB).ward(wB).lat(new BigDecimal("21.028511")).lng(new BigDecimal("105.804817"))
                .matchScore(new BigDecimal("1.000")).normalizationStatus(NormalizationStatus.VERIFIED).build());

        Hub hubA = hubRepository.saveAndFlush(Hub.builder().code("H1_" + tag.toUpperCase()).name("Hub A " + tag)
                .level(HubLevel.LOCAL_POST_OFFICE).addressId(addrA.getId())
                .lat(new BigDecimal("10.776889")).lng(new BigDecimal("106.700806")).build());
        Hub hubB = hubRepository.saveAndFlush(Hub.builder().code("H2_" + tag.toUpperCase()).name("Hub B " + tag)
                .level(HubLevel.LOCAL_POST_OFFICE).addressId(addrB.getId())
                .lat(new BigDecimal("21.028511")).lng(new BigDecimal("105.804817")).build());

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

        User dA = saveStaff("da_" + tag, Role.ROLE_DISPATCHER, hubA.getId(), null, "DA" + tag, 50000, 35);
        User dB = saveStaff("db_" + tag, Role.ROLE_DISPATCHER, hubB.getId(), null, "DB" + tag, 50000, 35);
        User sA = saveStaff("sa_" + tag, Role.ROLE_SHIPPER, hubA.getId(), null, "SA" + tag, 5000, 5);
        User accA = saveStaff("aa_" + tag, Role.ROLE_ACCOUNTANT, hubA.getId(), FinanceScope.HUB, "AA" + tag, 50000, 35);
        User accB = saveStaff("ab_" + tag, Role.ROLE_ACCOUNTANT, hubB.getId(), FinanceScope.HUB, "AB" + tag, 50000, 35);

        return new Fixture(hubA, hubB, addrA, st, rc, shop, dA, dB, sA, accA, accB);
    }

    private User saveStaff(String username, Role role, UUID hubId, FinanceScope finScope, String empCode, int maxCap, int maxOrders) {
        User u = User.builder().username(username).email(username + "@express.vn").status(Status.ACTIVE).roles(Set.of(role)).build();
        u.setStaffProfile(StaffProfile.builder().user(u).hubId(hubId).financeScope(finScope).employeeCode(empCode.toUpperCase())
                .maxCapacityGram(maxCap).maxOrdersPerShift(maxOrders).build());
        return userRepository.saveAndFlush(u);
    }

    private Shipment saveShipment(Fixture f, Hub originHub, Hub destHub, ShipmentStatus status, int weightGram) {
        String code = "P2" + UUID.randomUUID().toString().replace("-", "").substring(0, 12).toUpperCase();
        return shipmentRepository.saveAndFlush(Shipment.builder()
                .trackingCode(code).shop(f.shop).serviceType(f.serviceType).rateCard(f.rateCard)
                .currentStatus(status).originHub(originHub).destHub(destHub).currentHub(originHub)
                .senderName("Sender").senderPhone("0901234567").pickupAddress(f.addrA)
                .receiverName("Receiver").receiverPhone("0909876543").deliveryAddress(f.addrA)
                .actualWeightGram(weightGram).chargeableWeightGram(weightGram)
                .declaredValue(BigDecimal.ZERO).codAmount(new BigDecimal("100000.00"))
                .baseFee(new BigDecimal("20000.00")).shippingFee(new BigDecimal("20000.00"))
                .insuranceFee(BigDecimal.ZERO).returnFee(new BigDecimal("10000.00"))
                .feePayer(FeePayer.SENDER).amountToCollect(new BigDecimal("100000.00"))
                .build());
    }

    private record Fixture(Hub hubA, Hub hubB, Address addrA, ServiceType serviceType, RateCard rateCard,
                           User shop, User dispatcherA, User dispatcherB, User shipperA, User hubAccA, User hubAccB) {
    }
}
