package com.ryan.logisticexpress.dispatch;

import com.ryan.logisticexpress.dispatch.dto.DispatchDtos.ShipperTasksResponse;
import com.ryan.logisticexpress.dispatch.repository.DeliveryStopRepository;
import com.ryan.logisticexpress.dispatch.repository.DispatchRouteRepository;
import com.ryan.logisticexpress.dispatch.service.DispatchService;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import com.ryan.logisticexpress.hub.service.HubOperationService;
import com.ryan.logisticexpress.pricing.entity.RateCard;
import com.ryan.logisticexpress.pricing.entity.ServiceType;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.privacy.service.PhoneMaskingService;
import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.service.ShipmentService;
import com.ryan.logisticexpress.shipment.service.ShipmentStateMachine;
import com.ryan.logisticexpress.user.dto.StaffProfileResponse;
import com.ryan.logisticexpress.user.dto.StaffResponse;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.enums.Status;
import com.ryan.logisticexpress.user.service.UserService;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.ui.ExtendedModelMap;
import org.springframework.ui.Model;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

class ShipperPageControllerTest {

    private final UserService userService = Mockito.mock(UserService.class);
    private final HubOperationService hubOperationService = Mockito.mock(HubOperationService.class);
    private final ShipperPageController controller = new ShipperPageController(userService, hubOperationService);

    private Authentication shipperAuth(UUID userId) {
        CustomUserDetails details = new CustomUserDetails(
                userId,
                "shipper_01",
                "shipper01@logisticexpress.vn",
                "",
                Status.ACTIVE,
                0,
                false,
                Set.of(new SimpleGrantedAuthority("ROLE_SHIPPER"))
        );
        return new UsernamePasswordAuthenticationToken(details, null, details.getAuthorities());
    }

    @Test
    void tasks_populatesDriverVehicleAndHubAttributes() {
        UUID userId = UUID.randomUUID();
        UUID hubId = UUID.randomUUID();

        StaffProfileResponse sp = new StaffProfileResponse(userId, hubId, "NV-HCM-01", "59X3-888.99", 50000, 35, null);
        StaffResponse staff = new StaffResponse(
                userId, "shipper_01", "shipper01@logisticexpress.vn", "Trần Quốc Bảo", "0908111222",
                Status.ACTIVE, Set.of(Role.ROLE_SHIPPER), sp, Instant.now(), Instant.now()
        );
        Hub hub = Hub.builder()
                .id(hubId)
                .code("HUB-HCM-01")
                .name("Bưu cục Sài Gòn")
                .level(HubLevel.LOCAL_POST_OFFICE)
                .build();

        when(userService.getStaffById(userId)).thenReturn(staff);
        when(hubOperationService.getHubOrThrow(hubId)).thenReturn(hub);

        Model model = new ExtendedModelMap();
        String view = controller.tasks("pickup", "2026-12-02", "le261202ab12", shipperAuth(userId), model);

        assertEquals("shipper/tasks", view);
        assertEquals("tasks", model.getAttribute("activeNav"));
        assertEquals("pickup", model.getAttribute("initialTab"));
        assertEquals("2026-12-02", model.getAttribute("initialDate"));
        assertEquals("LE261202AB12", model.getAttribute("initialOpenCode"));
        assertEquals("Trần Quốc Bảo", model.getAttribute("shipperDisplayName"));
        assertEquals("TB", model.getAttribute("shipperInitials"));
        assertEquals("NV-HCM-01", model.getAttribute("employeeCode"));
        assertEquals("59X3-888.99", model.getAttribute("vehiclePlate"));
        assertEquals("HUB-HCM-01", model.getAttribute("hubCode"));
        assertEquals("Bưu cục Sài Gòn", model.getAttribute("hubName"));
        assertEquals(50, model.getAttribute("maxCapacityKg"));
        assertEquals(35, model.getAttribute("maxOrdersPerShift"));
    }

    @Test
    void allShipperRoutes_handleFallbackGracefully() {
        UUID userId = UUID.randomUUID();
        when(userService.getStaffById(userId)).thenThrow(new RuntimeException("Simulated fallback"));
        Authentication auth = shipperAuth(userId);

        assertEquals("redirect:/shipper/tasks", controller.rootRedirect());

        Model mMap = new ExtendedModelMap();
        assertEquals("shipper/map", controller.routeMap("invalid-date", "le99", auth, mMap));
        assertEquals("map", mMap.getAttribute("activeNav"));
        assertEquals("LE99", mMap.getAttribute("focusTrackingCode"));

        Model mCod = new ExtendedModelMap();
        assertEquals("shipper/cod", controller.cod("ledger", auth, mCod));
        assertEquals("cod", mCod.getAttribute("activeNav"));
        assertEquals("ledger", mCod.getAttribute("initialCodTab"));

        Model mProf = new ExtendedModelMap();
        assertEquals("shipper/profile", controller.profile(auth, mProf));
        assertEquals("profile", mProf.getAttribute("activeNav"));
    }

    @Test
    void getShipperTasks_includesPickupTasksWithK1MaskingByStatus() {
        UUID shipperId = UUID.randomUUID();
        User shipper = User.builder().id(shipperId).username("shipper_01").roles(Set.of(Role.ROLE_SHIPPER)).build();
        User shop = User.builder().id(UUID.randomUUID()).username("shop_01").roles(Set.of(Role.ROLE_SHOP)).build();
        ServiceType st = ServiceType.builder().id(UUID.randomUUID()).code("STANDARD").name("Tiêu chuẩn").volumetricDivisor(6000).slaHours(48).build();
        RateCard rc = RateCard.builder().id(UUID.randomUUID()).serviceType(st).build();

        Shipment assignedPickup = Shipment.builder()
                .id(UUID.randomUUID())
                .trackingCode("LE261202PK01")
                .shop(shop)
                .serviceType(st)
                .rateCard(rc)
                .currentStatus(ShipmentStatus.PICKUP_ASSIGNED)
                .assignedPickupShipper(shipper)
                .senderName("Shop Minh Anh")
                .senderPhone("0909123456")
                .receiverName("Nguyễn Văn B")
                .receiverPhone("0912999888")
                .actualWeightGram(1200)
                .chargeableWeightGram(1200)
                .feePayer(FeePayer.SENDER)
                .createdAt(Instant.now())
                .build();

        Shipment pickedUp = Shipment.builder()
                .id(UUID.randomUUID())
                .trackingCode("LE261202PK02")
                .shop(shop)
                .serviceType(st)
                .rateCard(rc)
                .currentStatus(ShipmentStatus.PICKED_UP)
                .assignedPickupShipper(shipper)
                .senderName("Shop Minh Anh")
                .senderPhone("0909123456")
                .receiverName("Nguyễn Văn C")
                .receiverPhone("0912777666")
                .actualWeightGram(800)
                .chargeableWeightGram(800)
                .feePayer(FeePayer.SENDER)
                .createdAt(Instant.now())
                .build();

        DispatchRouteRepository routeRepo = Mockito.mock(DispatchRouteRepository.class);
        DeliveryStopRepository stopRepo = Mockito.mock(DeliveryStopRepository.class);
        ShipmentService shipmentService = Mockito.mock(ShipmentService.class);
        ShipmentStateMachine stateMachine = Mockito.mock(ShipmentStateMachine.class);
        TransactionTemplate txTemplate = Mockito.mock(TransactionTemplate.class);

        when(routeRepo.findByShipperIdAndRouteDateOrderByIdAsc(eq(shipperId), any())).thenReturn(List.of());
        when(shipmentService.findShipmentsByPickupShipperAndStatuses(eq(shipperId), any()))
                .thenReturn(List.of(assignedPickup, pickedUp));
        when(shipmentService.findShipmentsByDeliveryShipperAndStatuses(eq(shipperId), any()))
                .thenReturn(List.of());

        DispatchService dispatchService = new DispatchService(
                routeRepo,
                stopRepo,
                shipmentService,
                stateMachine,
                hubOperationService,
                userService,
                new PhoneMaskingService(),
                txTemplate,
                "target/test-pod"
        );

        ShipperTasksResponse res = dispatchService.getShipperTasks(shipperId, LocalDate.of(2026, 12, 2));
        assertEquals(2, res.pickupTasks().size());

        // PICKUP_ASSIGNED reveals sender PII, masks receiver PII
        assertEquals("0909123456", res.pickupTasks().get(0).senderPhone());
        assertTrue(res.pickupTasks().get(0).receiverPhone().contains("****"));

        // Once PICKED_UP, sender PII is immediately masked per Guardrail #6 (K1)
        assertTrue(res.pickupTasks().get(1).senderPhone().contains("****"));
        assertTrue(res.pickupTasks().get(1).receiverPhone().contains("****"));
    }

    @Test
    void allShipperTemplates_renderThroughThymeleafWithoutErrors() {
        org.thymeleaf.templateresolver.ClassLoaderTemplateResolver resolver =
                new org.thymeleaf.templateresolver.ClassLoaderTemplateResolver();
        resolver.setPrefix("templates/");
        resolver.setSuffix(".html");
        resolver.setTemplateMode("HTML");
        resolver.setCharacterEncoding("UTF-8");

        org.thymeleaf.spring6.SpringTemplateEngine engine = new org.thymeleaf.spring6.SpringTemplateEngine();
        engine.setTemplateResolver(resolver);
        engine.setLinkBuilder(new org.thymeleaf.linkbuilder.StandardLinkBuilder() {
            @Override
            protected String computeContextPath(
                    org.thymeleaf.context.IExpressionContext context,
                    String base,
                    java.util.Map<String, Object> parameters
            ) {
                return "";
            }
        });

        UUID userId = UUID.randomUUID();
        Authentication auth = shipperAuth(userId);

        for (String page : List.of("tasks", "map", "cod", "profile")) {
            ExtendedModelMap model = new ExtendedModelMap();
            String view = switch (page) {
                case "tasks" -> controller.tasks("delivery", "2026-12-02", "", auth, model);
                case "map" -> controller.routeMap("2026-12-02", "", auth, model);
                case "cod" -> controller.cod("handovers", auth, model);
                default -> controller.profile(auth, model);
            };
            org.thymeleaf.context.Context ctx = new org.thymeleaf.context.Context();
            ctx.setVariables(model);
            String html = engine.process(view, ctx);
            assertNotNull(html);
            assertTrue(html.contains("UTE Express Driver"));
            assertTrue(html.contains("/js/shipper/shipper-common.js"));
        }
    }
}
