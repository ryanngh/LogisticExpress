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
import com.ryan.logisticexpress.cod.dto.CodDtos.OpenShiftHandoverRequest;
import com.ryan.logisticexpress.cod.service.CodLedgerService;
import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ConflictException;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
import com.ryan.logisticexpress.dispatch.dto.DispatchDtos.AssignRouteRequest;
import com.ryan.logisticexpress.dispatch.dto.DispatchDtos.DeliverStopRequest;
import com.ryan.logisticexpress.dispatch.dto.DispatchDtos.DispatchRouteResponse;
import com.ryan.logisticexpress.dispatch.entity.DeliveryStop;
import com.ryan.logisticexpress.dispatch.entity.DispatchRoute;
import com.ryan.logisticexpress.dispatch.enums.RouteStatus;
import com.ryan.logisticexpress.dispatch.enums.StopStatus;
import com.ryan.logisticexpress.dispatch.repository.DeliveryStopRepository;
import com.ryan.logisticexpress.dispatch.repository.DispatchRouteRepository;
import com.ryan.logisticexpress.dispatch.service.DispatchService;
import com.ryan.logisticexpress.dispatch.service.RouteSimulatorService;
import com.ryan.logisticexpress.hub.dto.LinehaulDtos.CreateManifestRequest;
import com.ryan.logisticexpress.hub.dto.LinehaulDtos.DispatchTripRequest;
import com.ryan.logisticexpress.hub.dto.LinehaulDtos.ManifestResponse;
import com.ryan.logisticexpress.hub.dto.LinehaulDtos.MissingResolutionAction;
import com.ryan.logisticexpress.hub.dto.LinehaulDtos.ReceiveManifestRequest;
import com.ryan.logisticexpress.hub.dto.LinehaulDtos.ResolveMissingItemRequest;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import com.ryan.logisticexpress.hub.enums.ManifestStatus;
import com.ryan.logisticexpress.hub.repository.HubRepository;
import com.ryan.logisticexpress.hub.repository.ManifestRepository;
import com.ryan.logisticexpress.hub.service.ManifestService;
import com.ryan.logisticexpress.ops.OpsPageController;
import com.ryan.logisticexpress.pricing.dto.CreateRateCardRequest;
import com.ryan.logisticexpress.pricing.dto.RateCardResponse;
import com.ryan.logisticexpress.pricing.entity.RateCard;
import com.ryan.logisticexpress.pricing.entity.ServiceType;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.pricing.enums.ZoneType;
import com.ryan.logisticexpress.pricing.repository.RateCardRepository;
import com.ryan.logisticexpress.pricing.repository.ServiceTypeRepository;
import com.ryan.logisticexpress.pricing.service.PricingEngineService;
import com.ryan.logisticexpress.publicweb.PublicPageController;
import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.shipment.dto.ShopActionDtos.RescheduleDeliveryRequest;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.entity.TrackingEvent;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.repository.ShipmentRepository;
import com.ryan.logisticexpress.shipment.repository.TrackingEventRepository;
import com.ryan.logisticexpress.shipment.service.ShipmentService;
import com.ryan.logisticexpress.shipment.service.ShipmentStateMachine;
import com.ryan.logisticexpress.user.entity.ShopProfile;
import com.ryan.logisticexpress.user.entity.StaffProfile;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.entity.UserProfile;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.enums.Status;
import com.ryan.logisticexpress.user.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.ui.ExtendedModelMap;
import org.springframework.ui.Model;

import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
class BusinessLogicHardeningIntegrationTest {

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
    @Autowired private TrackingEventRepository trackingEventRepository;
    @Autowired private DispatchRouteRepository dispatchRouteRepository;
    @Autowired private DeliveryStopRepository deliveryStopRepository;
    @Autowired private ManifestRepository manifestRepository;
    @Autowired private ShipmentStateMachine shipmentStateMachine;
    @Autowired private ShipmentService shipmentService;
    @Autowired private DispatchService dispatchService;
    @Autowired private ManifestService manifestService;
    @Autowired private CodLedgerService codLedgerService;
    @Autowired private KpiDashboardService kpiDashboardService;
    @Autowired private OpsPageController opsPageController;
    @Autowired private PublicPageController publicPageController;
    @Autowired private RouteSimulatorService routeSimulatorService;

    @Test
    void a4_opsShipmentDetail_computesNetPayoutCorrectlyByStatusAndFeePayer() {
        Fixture f = createFixture(50000, 35);
        Shipment returned = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.RETURNED, FeePayer.RECEIVER,
                new BigDecimal("400000.00"), new BigDecimal("30000.00"), new BigDecimal("15000.00"), new BigDecimal("430000.00"));
        Shipment cancelled = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.CANCELLED, FeePayer.SENDER,
                new BigDecimal("200000.00"), new BigDecimal("25000.00"), BigDecimal.ZERO, new BigDecimal("200000.00"));
        Shipment receiverPays = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.DELIVERED, FeePayer.RECEIVER,
                new BigDecimal("300000.00"), new BigDecimal("30000.00"), BigDecimal.ZERO, new BigDecimal("330000.00"));
        Shipment senderPays = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.DELIVERED, FeePayer.SENDER,
                new BigDecimal("300000.00"), new BigDecimal("30000.00"), BigDecimal.ZERO, new BigDecimal("300000.00"));

        Authentication adminAuth = authFor(f.admin, "ROLE_ADMIN");
        SecurityContextHolder.getContext().setAuthentication(adminAuth);
        try {
            Model mRet = new ExtendedModelMap();
            opsPageController.shipmentDetail(returned.getTrackingCode(), adminAuth, mRet);
            assertEquals(true, mRet.getAttribute("isNegativeNet"));
            assertTrue(String.valueOf(mRet.getAttribute("netPayoutFormatted")).contains("-45"));
            assertEquals("−(cước + phí hoàn)", mRet.getAttribute("netPayoutFormula"));

            Model mCancel = new ExtendedModelMap();
            opsPageController.shipmentDetail(cancelled.getTrackingCode(), adminAuth, mCancel);
            assertEquals(false, mCancel.getAttribute("isNegativeNet"));
            assertEquals("0 đ", String.valueOf(mCancel.getAttribute("netPayoutFormatted")).replace('\u00A0', ' ').trim());

            Model mRec = new ExtendedModelMap();
            opsPageController.shipmentDetail(receiverPays.getTrackingCode(), adminAuth, mRec);
            assertTrue(String.valueOf(mRec.getAttribute("netPayoutFormatted")).contains("300"));
            assertEquals("= COD", mRec.getAttribute("netPayoutFormula"));

            Model mSen = new ExtendedModelMap();
            opsPageController.shipmentDetail(senderPays.getTrackingCode(), adminAuth, mSen);
            assertTrue(String.valueOf(mSen.getAttribute("netPayoutFormatted")).contains("270"));
            assertEquals("COD − cước", mSen.getAttribute("netPayoutFormula"));
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    @Test
    void a5_kpiDashboard_excludesCancelledAndIncludesReturnFeeAndUsesActiveTotal() {
        Fixture f = createFixture(50000, 35);
        // Active DELIVERED: 30,000
        saveShipment(f, f.hubA, f.hubA, ShipmentStatus.DELIVERED, FeePayer.SENDER,
                new BigDecimal("100000.00"), new BigDecimal("30000.00"), BigDecimal.ZERO, new BigDecimal("100000.00"));
        // Active RETURNED: 20,000 shipping + 10,000 return = 30,000
        saveShipment(f, f.hubA, f.hubA, ShipmentStatus.RETURNED, FeePayer.SENDER,
                new BigDecimal("100000.00"), new BigDecimal("20000.00"), new BigDecimal("10000.00"), new BigDecimal("100000.00"));
        // CANCELLED: must be excluded from revenue AND denominator
        saveShipment(f, f.hubA, f.hubA, ShipmentStatus.CANCELLED, FeePayer.SENDER,
                new BigDecimal("500000.00"), new BigDecimal("90000.00"), BigDecimal.ZERO, new BigDecimal("500000.00"));

        LocalDate today = LocalDate.now(VN_ZONE);
        AnalyticsOverviewResponse ov = kpiDashboardService.getOverview(today, today, f.hubA.getId(), null);

        assertEquals(3L, ov.kpi().totalShipments());
        assertEquals(new BigDecimal("60000.00"), ov.kpi().totalShippingRevenue());
        // avgCostPerOrder = 60,000 / 2 active shipments = 30,000 (NOT 60,000 / 3 = 20,000)
        assertEquals(new BigDecimal("30000.00"), ov.kpi().avgCostPerOrder());
    }

    @Test
    void b1_publicTracking_stripsFreeTextNoteAndOmitsCodFinancialFields() {
        Fixture f = createFixture(50000, 35);
        Shipment s = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.AT_DEST_HUB, FeePayer.RECEIVER,
                new BigDecimal("987654.00"), new BigDecimal("30000.00"), BigDecimal.ZERO, new BigDecimal("1017654.00"));
        shipmentStateMachine.validateAndTransition(
                s,
                ShipmentStatus.OUT_FOR_DELIVERY,
                f.dispatcherA,
                "OUT_FOR_DELIVERY",
                "Giao cho Nguyen Van Secret SDT 0912345678 so tien COD 987654d nha 123 Duong Bi Mat",
                f.hubA,
                null,
                null
        );

        ResponseEntity<?> response = publicPageController.lookupPublicTracking(s.getTrackingCode());
        assertEquals(200, response.getStatusCode().value());
        String body = String.valueOf(response.getBody());

        assertFalse(body.contains("Nguyen Van Secret"), "Public tracking leaked recipient name from note");
        assertFalse(body.contains("0912345678"), "Public tracking leaked phone from note");
        assertFalse(body.contains("Duong Bi Mat"), "Public tracking leaked street address from note");
        assertFalse(body.contains("987654"), "Public tracking leaked COD amount");
        assertFalse(body.contains("1017654"), "Public tracking leaked amountToCollect");
        assertFalse(body.contains("codAmount"), "Public tracking DTO must not expose codAmount");
        assertFalse(body.contains("amountToCollect"), "Public tracking DTO must not expose amountToCollect");
    }

    @Test
    void b2_cancelPlannedRoute_skipsStopsFreesShipmentsBlocksInProgressAndEnforcesHubScope() {
        Fixture f = createFixture(50000, 35);
        Shipment s = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("100000.00"), new BigDecimal("20000.00"), BigDecimal.ZERO, new BigDecimal("100000.00"));

        DispatchRoute planned = dispatchRouteRepository.saveAndFlush(DispatchRoute.builder()
                .hub(f.hubA)
                .shipper(f.shipperA)
                .routeDate(LocalDate.now(VN_ZONE))
                .status(RouteStatus.PLANNED)
                .optimizedDistanceKm(new BigDecimal("5.40"))
                .totalParcels(1)
                .totalWeightGram(1000)
                .build());
        deliveryStopRepository.saveAndFlush(DeliveryStop.builder()
                .route(planned)
                .shipment(s)
                .stopSequence(1)
                .stopStatus(StopStatus.PENDING)
                .build());

        // Hub B dispatcher is forbidden
        assertThrows(ForbiddenException.class, () ->
                dispatchService.cancelPlannedRoute(planned.getId(), f.dispatcherB.getId()));

        // Hub A dispatcher cancels PLANNED route
        DispatchRouteResponse cancelled = dispatchService.cancelPlannedRoute(planned.getId(), f.dispatcherA.getId());
        assertEquals(RouteStatus.CANCELLED, cancelled.status());
        List<DeliveryStop> stops = deliveryStopRepository.findByRouteIdOrderByStopSequenceAsc(planned.getId());
        assertEquals(StopStatus.SKIPPED, stops.get(0).getStopStatus());
        assertEquals("ROUTE_CANCELLED", stops.get(0).getFailureReasonCode());

        // Shipment is now free to be assigned manually (and C3: optimizedDistanceKm is null)
        DispatchRouteResponse manual = dispatchService.assignManualRoute(
                new AssignRouteRequest(f.shipperA.getId(), List.of(s.getId()), f.hubA.getId(), LocalDate.now(VN_ZONE), "re-dispatch"),
                f.dispatcherA.getId()
        );
        assertNull(manual.optimizedDistanceKm());
        assertEquals(RouteStatus.IN_PROGRESS, manual.status());

        // Cannot cancel an IN_PROGRESS route
        ConflictException ex = assertThrows(ConflictException.class, () ->
                dispatchService.cancelPlannedRoute(manual.id(), f.dispatcherA.getId()));
        assertEquals("INVALID_ROUTE_STATUS", ex.getErrorCode());
    }

    @Test
    void b3_manifestRemoveCancelAndResolveMissingWithProgressionGuard() {
        Fixture f = createFixture(50000, 35);
        Shipment s1 = saveShipment(f, f.hubA, f.hubB, ShipmentStatus.AT_ORIGIN_HUB, FeePayer.SENDER,
                BigDecimal.ZERO, new BigDecimal("25000.00"), BigDecimal.ZERO, BigDecimal.ZERO);
        Shipment s2 = saveShipment(f, f.hubA, f.hubB, ShipmentStatus.AT_ORIGIN_HUB, FeePayer.SENDER,
                BigDecimal.ZERO, new BigDecimal("25000.00"), BigDecimal.ZERO, BigDecimal.ZERO);
        Shipment s3 = saveShipment(f, f.hubA, f.hubB, ShipmentStatus.AT_ORIGIN_HUB, FeePayer.SENDER,
                BigDecimal.ZERO, new BigDecimal("25000.00"), BigDecimal.ZERO, BigDecimal.ZERO);

        // Create OPEN manifest, remove s1, then cancel OPEN manifest
        ManifestResponse open = manifestService.createManifest(
                new CreateManifestRequest(f.hubA.getId(), f.hubB.getId(), List.of(s1.getTrackingCode(), s2.getTrackingCode())),
                f.dispatcherA.getId()
        );
        ManifestResponse removed = manifestService.removeItemFromManifest(open.id(), s1.getId(), f.dispatcherA.getId());
        assertEquals(1, removed.items().size());
        ManifestResponse cancelled = manifestService.cancelManifest(open.id(), f.dispatcherA.getId());
        assertEquals(ManifestStatus.CANCELLED, cancelled.status());

        // Create a fresh manifest with s1, s2, s3 -> seal -> reject remove/cancel -> dispatch -> receive only s1 (s2, s3 missing)
        ManifestResponse m = manifestService.createManifest(
                new CreateManifestRequest(f.hubA.getId(), f.hubB.getId(),
                        List.of(s1.getTrackingCode(), s2.getTrackingCode(), s3.getTrackingCode())),
                f.dispatcherA.getId()
        );
        manifestService.sealManifest(m.id(), f.dispatcherA.getId());

        assertThrows(ConflictException.class, () -> manifestService.removeItemFromManifest(m.id(), s1.getId(), f.dispatcherA.getId()));
        assertThrows(ConflictException.class, () -> manifestService.cancelManifest(m.id(), f.dispatcherA.getId()));

        manifestService.dispatchTrip(
                new DispatchTripRequest(f.hubA.getId(), f.hubB.getId(), List.of(m.id()), "51H-12345", "Tai Xe A"),
                f.dispatcherA.getId()
        );

        ManifestResponse disc = manifestService.receiveManifest(
                m.id(),
                new ReceiveManifestRequest(List.of(s1.getTrackingCode()), "Thiếu 2 kiện"),
                f.dispatcherB.getId()
        );
        assertEquals(ManifestStatus.DISCREPANCY, disc.status());

        // Resolve s2 as FOUND_AT_DEST by hub B dispatcher
        ManifestResponse resDest = manifestService.resolveMissingItem(
                m.id(), s2.getId(), new ResolveMissingItemRequest(MissingResolutionAction.FOUND_AT_DEST, "Thấy ở kho B"),
                f.dispatcherB.getId()
        );
        assertEquals(ShipmentStatus.AT_DEST_HUB, shipmentRepository.findById(s2.getId()).orElseThrow().getCurrentStatus());
        var s2Item = resDest.items().stream().filter(i -> i.shipmentId().equals(s2.getId())).findFirst().orElseThrow();
        assertEquals("FOUND_AT_DEST", s2Item.resolutionAction());
        assertNotNull(s2Item.resolvedAt());

        // Resolve s3 as FOUND_AT_ORIGIN by hub A dispatcher
        manifestService.resolveMissingItem(
                m.id(), s3.getId(), new ResolveMissingItemRequest(MissingResolutionAction.FOUND_AT_ORIGIN, "Còn sót ở kho A"),
                f.dispatcherA.getId()
        );
        assertEquals(ShipmentStatus.AT_ORIGIN_HUB, shipmentRepository.findById(s3.getId()).orElseThrow().getCurrentStatus());

        // Guard test: missing item whose shipment already progressed must throw SHIPMENT_ALREADY_PROGRESSED
        Shipment s4 = saveShipment(f, f.hubA, f.hubB, ShipmentStatus.AT_ORIGIN_HUB, FeePayer.SENDER,
                BigDecimal.ZERO, new BigDecimal("25000.00"), BigDecimal.ZERO, BigDecimal.ZERO);
        ManifestResponse m2 = manifestService.createManifest(
                new CreateManifestRequest(f.hubA.getId(), f.hubB.getId(), List.of(s4.getTrackingCode())),
                f.dispatcherA.getId()
        );
        manifestService.sealManifest(m2.id(), f.dispatcherA.getId());
        manifestService.dispatchTrip(
                new DispatchTripRequest(f.hubA.getId(), f.hubB.getId(), List.of(m2.id()), "51H-99999", "Tai Xe B"),
                f.dispatcherA.getId()
        );
        manifestService.receiveManifest(m2.id(), new ReceiveManifestRequest(List.of(), "Báo thiếu"), f.dispatcherB.getId());
        // Simulate s4 moving to dest hub via another operation
        Shipment s4Entity = shipmentRepository.findById(s4.getId()).orElseThrow();
        shipmentStateMachine.validateAndTransition(s4Entity, ShipmentStatus.AT_DEST_HUB, f.dispatcherB, "MANUAL_SCAN", "arrived", f.hubB, null, null);

        ConflictException progressed = assertThrows(ConflictException.class, () ->
                manifestService.resolveMissingItem(
                        m2.id(), s4.getId(), new ResolveMissingItemRequest(MissingResolutionAction.RETURN_TO_SHOP, "late"),
                        f.dispatcherA.getId()
                ));
        assertEquals("SHIPMENT_ALREADY_PROGRESSED", progressed.getErrorCode());
    }

    @Test
    void b4_c3_assignManualRoute_enforcesOpenHandoverAndCapacityWithOverride() {
        // Shipper max capacity = 1500g, max orders = 1
        Fixture f = createFixture(1500, 1);
        Shipment s1 = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("100000.00"), new BigDecimal("20000.00"), BigDecimal.ZERO, new BigDecimal("100000.00"));
        Shipment s2 = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("100000.00"), new BigDecimal("20000.00"), BigDecimal.ZERO, new BigDecimal("100000.00"));

        // Over capacity & max orders without override -> 400 CAPACITY_LIMIT_EXCEEDED
        BadRequestException capEx = assertThrows(BadRequestException.class, () ->
                dispatchService.assignManualRoute(
                        new AssignRouteRequest(f.shipperA.getId(), List.of(s1.getId(), s2.getId()), f.hubA.getId(), LocalDate.now(VN_ZONE), "over", false),
                        f.dispatcherA.getId()
                ));
        assertEquals("CAPACITY_LIMIT_EXCEEDED", capEx.getErrorCode());

        // With explicit override -> succeeds & optimizedDistanceKm is NULL (C3)
        DispatchRouteResponse overridden = dispatchService.assignManualRoute(
                new AssignRouteRequest(f.shipperA.getId(), List.of(s1.getId(), s2.getId()), f.hubA.getId(), LocalDate.now(VN_ZONE), "override", true),
                f.dispatcherA.getId()
        );
        assertNull(overridden.optimizedDistanceKm());
        assertEquals(2, overridden.stops().size());

        // Deliver s1 so shipper has COD cash awaiting handover, then open shift handover -> blocks new manual assignment
        dispatchService.confirmDelivery(overridden.stops().get(0).id(), new DeliverStopRequest(null, null, "ok", null, null), f.shipperA.getId());
        Shipment s3 = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("100000.00"), new BigDecimal("20000.00"), BigDecimal.ZERO, new BigDecimal("100000.00"));
        codLedgerService.openShiftHandover(new OpenShiftHandoverRequest(f.hubA.getId(), LocalDate.now(VN_ZONE)), f.shipperA.getId());

        ConflictException hoEx = assertThrows(ConflictException.class, () ->
                dispatchService.assignManualRoute(
                        new AssignRouteRequest(f.shipperA.getId(), List.of(s3.getId()), f.hubA.getId(), LocalDate.now(VN_ZONE), "blocked", true),
                        f.dispatcherA.getId()
                ));
        assertEquals("SHIFT_HANDOVER_OPEN", hoEx.getErrorCode());
    }

    @Test
    void b5_rescheduleDelivery_rejectsPastDateAndAllowsTodayOrFuture() {
        Fixture f = createFixture(50000, 35);
        Shipment s = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                BigDecimal.ZERO, new BigDecimal("20000.00"), BigDecimal.ZERO, BigDecimal.ZERO);

        LocalDate yesterday = LocalDate.now(VN_ZONE).minusDays(1);
        BadRequestException past = assertThrows(BadRequestException.class, () ->
                shipmentService.rescheduleDelivery(s.getId(),
                        new RescheduleDeliveryRequest(0, 240, yesterday, "yesterday"), f.receiverUser.getId()));
        assertEquals("PAST_DELIVERY_DATE", past.getErrorCode());

        LocalDate tomorrow = LocalDate.now(VN_ZONE).plusDays(1);
        var updated = shipmentService.rescheduleDelivery(s.getId(),
                new RescheduleDeliveryRequest(0, 240, tomorrow, "tomorrow"), f.receiverUser.getId());
        assertEquals(tomorrow, updated.scheduledDeliveryDate());
    }

    @Test
    void b6_trackingTimeline_preservesDeterministicOrderEvenInSameSecond() {
        Fixture f = createFixture(50000, 35);
        Shipment s = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.OUT_FOR_DELIVERY, FeePayer.SENDER,
                BigDecimal.ZERO, new BigDecimal("20000.00"), BigDecimal.ZERO, BigDecimal.ZERO);

        // REFUSED auto-chains ON_HOLD_FOR_RETURN inside the same second
        shipmentStateMachine.validateAndTransition(s, ShipmentStatus.REFUSED, f.shipperA, "REFUSED", "Khách từ chối", f.hubA, null, null);

        List<TrackingEvent> events = trackingEventRepository.findByShipmentIdOrderByOccurredAtAsc(s.getId());
        assertEquals(2, events.size());
        assertEquals(ShipmentStatus.REFUSED, events.get(0).getStatus());
        assertEquals(ShipmentStatus.ON_HOLD_FOR_RETURN, events.get(1).getStatus());
        assertTrue(events.get(0).getEventSeq() < events.get(1).getEventSeq());
    }

    @Test
    void b7_podAndGps_enforceHubScopeForDispatchers() throws Exception {
        Fixture f = createFixture(50000, 35);
        Shipment s = saveShipment(f, f.hubA, f.hubA, ShipmentStatus.OUT_FOR_DELIVERY, FeePayer.SENDER,
                BigDecimal.ZERO, new BigDecimal("20000.00"), BigDecimal.ZERO, BigDecimal.ZERO);

        String podFilename = "test-pod-" + UUID.randomUUID() + ".png";
        Path podFile = Path.of("uploads/pod").resolve(podFilename);
        Files.createDirectories(podFile.getParent());
        Files.write(podFile, new byte[]{(byte) 0x89, 0x50, 0x4E, 0x47});

        try {
            DispatchRoute route = dispatchRouteRepository.saveAndFlush(DispatchRoute.builder()
                    .hub(f.hubA)
                    .shipper(f.shipperA)
                    .routeDate(LocalDate.now(VN_ZONE))
                    .status(RouteStatus.IN_PROGRESS)
                    .optimizedDistanceKm(null)
                    .totalParcels(1)
                    .totalWeightGram(1000)
                    .build());
            deliveryStopRepository.saveAndFlush(DeliveryStop.builder()
                    .route(route)
                    .shipment(s)
                    .stopSequence(1)
                    .podImageUrl("/api/pod/" + podFilename)
                    .stopStatus(StopStatus.DELIVERED)
                    .build());

            // Hub B dispatcher CANNOT load Hub A POD image
            assertThrows(ForbiddenException.class, () ->
                    dispatchService.loadPodImage(podFilename, f.dispatcherB.getId(), true));
            // Hub A dispatcher and Admin CAN load Hub A POD image
            assertNotNull(dispatchService.loadPodImage(podFilename, f.dispatcherA.getId(), true));
            assertNotNull(dispatchService.loadPodImage(podFilename, f.admin.getId(), true));

            // Hub B dispatcher CANNOT view Hub A shipment GPS
            assertFalse(routeSimulatorService.canUserViewShipmentGps(s, userDetails(f.dispatcherB, "ROLE_DISPATCHER")));
            assertTrue(routeSimulatorService.canUserViewShipmentGps(s, userDetails(f.dispatcherA, "ROLE_DISPATCHER")));
            assertTrue(routeSimulatorService.canUserViewShipmentGps(s, userDetails(f.admin, "ROLE_ADMIN")));
        } finally {
            Files.deleteIfExists(podFile);
        }
    }

    private Fixture createFixture(int maxCapGram, int maxOrders) {
        String tag = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        Province pA = provinceRepository.saveAndFlush(Province.builder().code("PA" + tag.substring(0, 5)).name("ProvA " + tag).region(Region.SOUTH).build());
        Province pB = provinceRepository.saveAndFlush(Province.builder().code("PB" + tag.substring(0, 5)).name("ProvB " + tag).region(Region.NORTH).build());
        Ward wA = wardRepository.saveAndFlush(Ward.builder().code("WA" + tag.substring(0, 5)).province(pA).name("WardA " + tag)
                .centerLat(new BigDecimal("10.776889")).centerLng(new BigDecimal("106.700806")).build());
        Ward wB = wardRepository.saveAndFlush(Ward.builder().code("WB" + tag.substring(0, 5)).province(pB).name("WardB " + tag)
                .centerLat(new BigDecimal("21.028511")).centerLng(new BigDecimal("105.804817")).build());
        Address addrA = addressRepository.saveAndFlush(Address.builder().rawText("123 A St").streetDetail("123 A St")
                .province(pA).ward(wA).lat(new BigDecimal("10.776889")).lng(new BigDecimal("106.700806"))
                .matchScore(new BigDecimal("1.000")).normalizationStatus(NormalizationStatus.VERIFIED).build());
        Address addrB = addressRepository.saveAndFlush(Address.builder().rawText("456 B St").streetDetail("456 B St")
                .province(pB).ward(wB).lat(new BigDecimal("21.028511")).lng(new BigDecimal("105.804817"))
                .matchScore(new BigDecimal("1.000")).normalizationStatus(NormalizationStatus.VERIFIED).build());

        Hub hubA = hubRepository.saveAndFlush(Hub.builder().code("HA_" + tag.toUpperCase()).name("Hub A " + tag)
                .level(HubLevel.LOCAL_POST_OFFICE).addressId(addrA.getId())
                .lat(new BigDecimal("10.776889")).lng(new BigDecimal("106.700806")).build());
        Hub hubB = hubRepository.saveAndFlush(Hub.builder().code("HB_" + tag.toUpperCase()).name("Hub B " + tag)
                .level(HubLevel.LOCAL_POST_OFFICE).addressId(addrB.getId())
                .lat(new BigDecimal("21.028511")).lng(new BigDecimal("105.804817")).build());

        ServiceType st = serviceTypeRepository.findByCode("STANDARD")
                .orElseGet(() -> serviceTypeRepository.saveAndFlush(ServiceType.builder()
                        .code("STANDARD").name("Standard").volumetricDivisor(6000).slaHours(48).build()));
        RateCardResponse createdRc = pricingEngineService.createRateCard(new CreateRateCardRequest(
                st.getId(), ZoneType.INTRA_PROVINCE, 1000, new BigDecimal("20000.00"), 500, new BigDecimal("5000.00"), new BigDecimal("0.50"), true
        ));
        RateCard rc = rateCardRepository.findById(createdRc.id()).orElseThrow();

        User admin = userRepository.saveAndFlush(User.builder()
                .username("adm_" + tag).email("adm_" + tag + "@express.vn").status(Status.ACTIVE).roles(Set.of(Role.ROLE_ADMIN)).build());
        User shop = User.builder().username("shp_" + tag).email("shp_" + tag + "@express.vn").status(Status.ACTIVE).roles(Set.of(Role.ROLE_SHOP)).build();
        shop.setShopProfile(ShopProfile.builder().user(shop).shopName("Shop " + tag).debtBalance(BigDecimal.ZERO).build());
        shop = userRepository.saveAndFlush(shop);

        String recvPhone = "09" + String.format("%08d", Math.abs(tag.hashCode()) % 100000000);
        User receiverUser = User.builder().username("rcv_" + tag).email("rcv_" + tag + "@express.vn").status(Status.ACTIVE).roles(Set.of(Role.ROLE_SHOP)).build();
        receiverUser.setProfile(UserProfile.builder().user(receiverUser).fullName("Receiver " + tag).phone(recvPhone).build());
        receiverUser.setShopProfile(ShopProfile.builder().user(receiverUser).shopName("Recv " + tag).debtBalance(BigDecimal.ZERO).build());
        receiverUser = userRepository.saveAndFlush(receiverUser);

        User dispatcherA = saveStaff("da_" + tag, Role.ROLE_DISPATCHER, hubA.getId(), "DA" + tag, 50000, 35);
        User dispatcherB = saveStaff("db_" + tag, Role.ROLE_DISPATCHER, hubB.getId(), "DB" + tag, 50000, 35);
        User shipperA = saveStaff("sa_" + tag, Role.ROLE_SHIPPER, hubA.getId(), "SA" + tag, maxCapGram, maxOrders);

        return new Fixture(hubA, hubB, addrA, addrB, st, rc, admin, shop, receiverUser, recvPhone, dispatcherA, dispatcherB, shipperA);
    }

    private User saveStaff(String username, Role role, UUID hubId, String empCode, int maxCap, int maxOrders) {
        User u = User.builder().username(username).email(username + "@express.vn").status(Status.ACTIVE).roles(Set.of(role)).build();
        u.setStaffProfile(StaffProfile.builder().user(u).hubId(hubId).employeeCode(empCode.toUpperCase())
                .maxCapacityGram(maxCap).maxOrdersPerShift(maxOrders).build());
        return userRepository.saveAndFlush(u);
    }

    private Shipment saveShipment(
            Fixture f, Hub originHub, Hub destHub, ShipmentStatus status, FeePayer feePayer,
            BigDecimal codAmount, BigDecimal shippingFee, BigDecimal returnFee, BigDecimal amountToCollect
    ) {
        String code = "LH" + UUID.randomUUID().toString().replace("-", "").substring(0, 12).toUpperCase();
        return shipmentRepository.saveAndFlush(Shipment.builder()
                .trackingCode(code)
                .shop(f.shop)
                .serviceType(f.serviceType)
                .rateCard(f.rateCard)
                .currentStatus(status)
                .originHub(originHub)
                .destHub(destHub)
                .currentHub(originHub)
                .senderName("Sender")
                .senderPhone("0901234567")
                .pickupAddress(f.addrA)
                .receiverName("Receiver")
                .receiverPhone(f.receiverPhone)
                .deliveryAddress(destHub.getId().equals(f.hubB.getId()) ? f.addrB : f.addrA)
                .actualWeightGram(1000)
                .chargeableWeightGram(1000)
                .declaredValue(BigDecimal.ZERO)
                .codAmount(codAmount)
                .baseFee(shippingFee)
                .shippingFee(shippingFee)
                .insuranceFee(BigDecimal.ZERO)
                .returnFee(returnFee)
                .feePayer(feePayer)
                .amountToCollect(amountToCollect)
                .build());
    }

    private CustomUserDetails userDetails(User u, String role) {
        return new CustomUserDetails(u.getId(), u.getUsername(), u.getEmail(), "", Status.ACTIVE, 0, false,
                Set.of(new SimpleGrantedAuthority(role)));
    }

    private Authentication authFor(User u, String role) {
        CustomUserDetails d = userDetails(u, role);
        return new UsernamePasswordAuthenticationToken(d, null, d.getAuthorities());
    }

    private record Fixture(
            Hub hubA, Hub hubB, Address addrA, Address addrB,
            ServiceType serviceType, RateCard rateCard,
            User admin, User shop, User receiverUser, String receiverPhone,
            User dispatcherA, User dispatcherB, User shipperA
    ) {
    }
}
