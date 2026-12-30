package com.ryan.logisticexpress.dispatch.service;

import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
import com.ryan.logisticexpress.common.exception.ResourceNotFoundException;
import com.ryan.logisticexpress.dispatch.entity.DeliveryStop;
import com.ryan.logisticexpress.dispatch.entity.DispatchRoute;
import com.ryan.logisticexpress.dispatch.enums.RouteStatus;
import com.ryan.logisticexpress.dispatch.repository.DeliveryStopRepository;
import com.ryan.logisticexpress.dispatch.repository.DispatchRouteRepository;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import com.ryan.logisticexpress.hub.service.HubScopeService;
import com.ryan.logisticexpress.privacy.service.PhoneMaskingService;
import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.exceptions.ShipmentNotFoundException;
import com.ryan.logisticexpress.shipment.service.ShipmentService;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.service.UserService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

@Slf4j
@Service
public class RouteSimulatorService {

    public static final String SIM_LOCATION_KEY_PREFIX = "sim:shipper:";
    public static final String SIM_LOCATION_KEY_SUFFIX = ":location";
    private static final Duration LOCATION_TTL = Duration.ofMinutes(30);
    private static final int STEPS_PER_LEG = 8;
    private static final double DEFAULT_LAT = 10.7769;
    private static final double DEFAULT_LNG = 106.7009;
    private static final Set<Role> OPS_ROLES = EnumSet.of(
            Role.ROLE_ADMIN,
            Role.ROLE_DISPATCHER
    );

    private final DispatchRouteRepository dispatchRouteRepository;
    private final DeliveryStopRepository deliveryStopRepository;
    private final ShipmentService shipmentService;
    private final UserService userService;
    private final StringRedisTemplate redisTemplate;
    private final SimpMessagingTemplate messagingTemplate;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Autowired(required = false)
    private HubScopeService hubScopeService;

    // ponytail: in-memory active simulation state & fallback location store; move active loop to distributed worker if horizontally scaled
    private final Map<UUID, ActiveSimulation> activeSimulations = new ConcurrentHashMap<>();
    private final Map<UUID, ShipperGpsSnapshot> fallbackLocations = new ConcurrentHashMap<>();

    @Autowired
    public RouteSimulatorService(
            DispatchRouteRepository dispatchRouteRepository,
            DeliveryStopRepository deliveryStopRepository,
            ShipmentService shipmentService,
            UserService userService,
            @Autowired(required = false) StringRedisTemplate redisTemplate,
            @Autowired(required = false) SimpMessagingTemplate messagingTemplate
    ) {
        this.dispatchRouteRepository = dispatchRouteRepository;
        this.deliveryStopRepository = deliveryStopRepository;
        this.shipmentService = shipmentService;
        this.userService = userService;
        this.redisTemplate = redisTemplate;
        this.messagingTemplate = messagingTemplate;
    }

    public static String redisLocationKey(UUID shipperId) {
        return SIM_LOCATION_KEY_PREFIX + shipperId + SIM_LOCATION_KEY_SUFFIX;
    }

    @Transactional(readOnly = true)
    public SimulationStatusResponse startRouteSimulation(UUID routeId, UUID actorId) {
        DispatchRoute route = dispatchRouteRepository.findById(routeId)
                .orElseThrow(() -> new ResourceNotFoundException("ROUTE_NOT_FOUND", "Dispatch route not found"));
        assertOpsHubAccess(actorId, route.getHub());

        if (route.getStatus() != RouteStatus.IN_PROGRESS && route.getStatus() != RouteStatus.PLANNED) {
            throw new BadRequestException("ROUTE_NOT_SIMULATABLE", "Only planned or active routes can be simulated");
        }

        List<DeliveryStop> stops = deliveryStopRepository.findByRouteIdOrderByStopSequenceAsc(routeId);
        List<double[]> anchors = new ArrayList<>();
        Hub hub = route.getHub();
        double hubLat = hub != null && hub.getLat() != null ? hub.getLat().doubleValue() : DEFAULT_LAT;
        double hubLng = hub != null && hub.getLng() != null ? hub.getLng().doubleValue() : DEFAULT_LNG;
        anchors.add(new double[]{hubLat, hubLng});

        for (DeliveryStop stop : stops) {
            if (!stop.getStopStatus().isActive()) {
                continue;
            }
            double[] pt = resolveAddressCoord(stop.getShipment().getDeliveryAddress(), hubLat, hubLng);
            anchors.add(pt);
        }
        if (anchors.size() == 1) {
            anchors.add(new double[]{hubLat + 0.015, hubLng + 0.015});
        }
        anchors.add(new double[]{hubLat, hubLng});

        List<double[]> waypoints = interpolatePath(anchors);
        UUID shipperId = route.getShipper().getId();
        ActiveSimulation sim = new ActiveSimulation(routeId, shipperId, waypoints, 0);
        activeSimulations.put(shipperId, sim);

        ShipperGpsSnapshot first = persistAndBroadcastStep(sim);
        return new SimulationStatusResponse(
                routeId,
                shipperId,
                true,
                first.lat(),
                first.lng(),
                first.stepIndex(),
                first.totalSteps(),
                first.updatedAt()
        );
    }

    @Transactional(readOnly = true)
    public SimulationStatusResponse stopRouteSimulation(UUID routeId, UUID actorId) {
        DispatchRoute route = dispatchRouteRepository.findById(routeId)
                .orElseThrow(() -> new ResourceNotFoundException("ROUTE_NOT_FOUND", "Dispatch route not found"));
        assertOpsHubAccess(actorId, route.getHub());

        UUID shipperId = route.getShipper().getId();
        activeSimulations.remove(shipperId);
        ShipperGpsSnapshot latest = readLocation(shipperId);
        return new SimulationStatusResponse(
                routeId,
                shipperId,
                false,
                latest != null ? latest.lat() : null,
                latest != null ? latest.lng() : null,
                latest != null ? latest.stepIndex() : 0,
                latest != null ? latest.totalSteps() : 0,
                Instant.now()
        );
    }

    @Scheduled(fixedDelayString = "${app.simulator.tick-ms}")
    public void scheduledTick() {
        for (UUID shipperId : List.copyOf(activeSimulations.keySet())) {
            try {
                advanceShipperOnce(shipperId);
            } catch (Exception ex) {
                log.warn("Route simulator tick failed for shipper {}: {}", shipperId, ex.getMessage());
            }
        }
    }

    @Transactional(readOnly = true)
    public ShipperGpsSnapshot advanceShipperOnce(UUID shipperId) {
        ActiveSimulation sim = activeSimulations.get(shipperId);
        if (sim == null) {
            return null;
        }
        synchronized (sim) {
            int nextIdx = sim.stepIndex + 1;
            if (nextIdx >= sim.waypoints.size()) {
                nextIdx = 0;
            }
            sim.stepIndex = nextIdx;
            return persistAndBroadcastStep(sim);
        }
    }

    @Transactional(readOnly = true)
    public boolean canUserViewShipmentGps(String trackingCode, CustomUserDetails user) {
        if (user == null || user.getId() == null || trackingCode == null || trackingCode.isBlank()) {
            return false;
        }
        return shipmentService.findEntityByTrackingCode(trackingCode)
                .map(shipment -> canUserViewShipmentGps(shipment, user))
                .orElse(false);
    }

    @Transactional(readOnly = true)
    public boolean canUserViewShipmentGps(Shipment shipment, CustomUserDetails user) {
        if (shipment == null || user == null || user.getId() == null) {
            return false;
        }
        User actor = userService.getUserEntityById(user.getId());
        if (actor.hasRole(Role.ROLE_ADMIN)) {
            return true;
        }
        if (actor.hasRole(Role.ROLE_DISPATCHER)) {
            if (hubScopeService != null) {
                return hubScopeService.canViewShipment(actor, shipment);
            }
            UUID staffHubId = actor.getStaffProfile() != null ? actor.getStaffProfile().getHubId() : null;
            if (staffHubId == null) {
                return false;
            }
            UUID originId = shipment.getOriginHub() != null ? shipment.getOriginHub().getId() : null;
            UUID destId = shipment.getDestHub() != null ? shipment.getDestHub().getId() : null;
            UUID currentId = shipment.getCurrentHub() != null ? shipment.getCurrentHub().getId() : null;
            return staffHubId.equals(originId) || staffHubId.equals(destId) || staffHubId.equals(currentId);
        }
        if (shipment.getAssignedDeliveryShipper() != null
                && actor.getId().equals(shipment.getAssignedDeliveryShipper().getId())) {
            return true;
        }
        if (shipment.getCurrentStatus() != ShipmentStatus.OUT_FOR_DELIVERY) {
            return false;
        }
        if (shipment.getShop() != null && actor.getId().equals(shipment.getShop().getId())) {
            return true;
        }
        String receiverPhone = PhoneMaskingService.normalizePhone(shipment.getReceiverPhone());
        String actorPhone = actor.getProfile() != null ? PhoneMaskingService.normalizePhone(actor.getProfile().getPhone()) : null;
        return receiverPhone != null && receiverPhone.equals(actorPhone);
    }

    @Transactional(readOnly = true)
    public LiveGpsResponse getLiveGpsForShipment(String trackingCode, CustomUserDetails user) {
        if (user == null || user.getId() == null) {
            throw new ForbiddenException("GPS_AUTH_REQUIRED", "Authentication is required to view live shipper GPS");
        }
        Shipment shipment = shipmentService.findEntityByTrackingCode(trackingCode)
                .orElseThrow(() -> new ShipmentNotFoundException(trackingCode));

        if (!canUserViewShipmentGps(shipment, user)) {
            throw new ForbiddenException("GPS_ACCESS_DENIED", "You do not have permission to view live GPS for this shipment");
        }

        UUID shipperId = shipment.getAssignedDeliveryShipper() != null
                ? shipment.getAssignedDeliveryShipper().getId()
                : null;
        ShipperGpsSnapshot snap = shipperId != null ? readLocation(shipperId) : null;

        Hub hub = shipment.getDestHub() != null ? shipment.getDestHub() : shipment.getOriginHub();
        double fallbackLat = hub != null && hub.getLat() != null ? hub.getLat().doubleValue() : DEFAULT_LAT;
        double fallbackLng = hub != null && hub.getLng() != null ? hub.getLng().doubleValue() : DEFAULT_LNG;
        double[] dest = resolveAddressCoord(shipment.getDeliveryAddress(), fallbackLat, fallbackLng);

        boolean active = snap != null && shipperId != null && activeSimulations.containsKey(shipperId);
        return new LiveGpsResponse(
                shipment.getTrackingCode(),
                shipment.getCurrentStatus().name(),
                shipperId,
                snap != null ? snap.lat() : null,
                snap != null ? snap.lng() : null,
                roundCoord(dest[0]),
                roundCoord(dest[1]),
                snap != null ? snap.updatedAt() : null,
                active
        );
    }

    public ShipperGpsSnapshot readLocation(UUID shipperId) {
        if (shipperId == null) {
            return null;
        }
        if (redisTemplate != null) {
            try {
                String raw = redisTemplate.opsForValue().get(redisLocationKey(shipperId));
                if (raw != null && !raw.isBlank()) {
                    return objectMapper.readValue(raw, ShipperGpsSnapshot.class);
                }
            } catch (Exception ex) {
                log.debug("Redis read fallback for {}: {}", redisLocationKey(shipperId), ex.getMessage());
            }
        }
        return fallbackLocations.get(shipperId);
    }

    public void saveLocation(UUID shipperId, ShipperGpsSnapshot snapshot) {
        fallbackLocations.put(shipperId, snapshot);
        if (redisTemplate != null) {
            try {
                String json = objectMapper.writeValueAsString(snapshot);
                redisTemplate.opsForValue().set(redisLocationKey(shipperId), json, LOCATION_TTL);
            } catch (Exception ex) {
                log.debug("Redis write fallback for {}: {}", redisLocationKey(shipperId), ex.getMessage());
            }
        }
    }

    private ShipperGpsSnapshot persistAndBroadcastStep(ActiveSimulation sim) {
        double[] pt = sim.waypoints.get(sim.stepIndex);
        ShipperGpsSnapshot snapshot = new ShipperGpsSnapshot(
                sim.shipperId,
                sim.routeId,
                roundCoord(pt[0]),
                roundCoord(pt[1]),
                sim.stepIndex,
                sim.waypoints.size(),
                Instant.now()
        );
        saveLocation(sim.shipperId, snapshot);

        if (messagingTemplate != null) {
            List<Shipment> activeDeliveries = shipmentService.findOutForDeliveryShipmentsByShipper(sim.shipperId);
            for (Shipment shipment : activeDeliveries) {
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("trackingCode", shipment.getTrackingCode());
                payload.put("shipperId", sim.shipperId.toString());
                payload.put("lat", snapshot.lat());
                payload.put("lng", snapshot.lng());
                payload.put("updatedAt", snapshot.updatedAt().toString());
                messagingTemplate.convertAndSend("/topic/tracking/" + shipment.getTrackingCode() + "/gps", (Object) payload);
            }
        }
        return snapshot;
    }

    private void assertOpsHubAccess(UUID actorId, Hub hub) {
        User actor = userService.getUserEntityById(actorId);
        if (hubScopeService != null) {
            hubScopeService.assertCanOperateLocalHub(actor, hub);
            return;
        }
        if (actor.hasRole(Role.ROLE_ADMIN)) {
            return;
        }
        if (actor.getStaffProfile() == null || actor.getStaffProfile().getHubId() == null) {
            throw new ForbiddenException("HUB_NOT_ASSIGNED", "Tài khoản điều phối chưa được gán Hub.");
        }
        if (hub == null || !hub.getId().equals(actor.getStaffProfile().getHubId())) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to this hub");
        }
        if (hub.getLevel() != HubLevel.LOCAL_POST_OFFICE) {
            throw new ForbiddenException("LOCAL_HUB_REQUIRED", "Chỉ bưu cục địa phương mới mô phỏng tuyến giao lẻ.");
        }
    }

    private List<double[]> interpolatePath(List<double[]> anchors) {
        List<double[]> points = new ArrayList<>();
        for (int i = 0; i < anchors.size() - 1; i++) {
            double[] a = anchors.get(i);
            double[] b = anchors.get(i + 1);
            for (int step = 0; step < STEPS_PER_LEG; step++) {
                double t = (double) step / STEPS_PER_LEG;
                points.add(new double[]{
                        a[0] + (b[0] - a[0]) * t,
                        a[1] + (b[1] - a[1]) * t
                });
            }
        }
        points.add(anchors.getLast());
        return points;
    }

    private double[] resolveAddressCoord(Address address, double fallbackLat, double fallbackLng) {
        if (address != null) {
            if (address.getLat() != null && address.getLng() != null) {
                return new double[]{address.getLat().doubleValue(), address.getLng().doubleValue()};
            }
            if (address.getWard() != null
                    && address.getWard().getCenterLat() != null
                    && address.getWard().getCenterLng() != null) {
                return new double[]{
                        address.getWard().getCenterLat().doubleValue(),
                        address.getWard().getCenterLng().doubleValue()
                };
            }
        }
        return new double[]{fallbackLat, fallbackLng};
    }

    private BigDecimal roundCoord(double value) {
        return BigDecimal.valueOf(value).setScale(6, RoundingMode.HALF_UP);
    }

    private static final class ActiveSimulation {
        private final UUID routeId;
        private final UUID shipperId;
        private final List<double[]> waypoints;
        private int stepIndex;

        private ActiveSimulation(UUID routeId, UUID shipperId, List<double[]> waypoints, int stepIndex) {
            this.routeId = routeId;
            this.shipperId = shipperId;
            this.waypoints = waypoints;
            this.stepIndex = stepIndex;
        }
    }

    public record ShipperGpsSnapshot(
            UUID shipperId,
            UUID routeId,
            BigDecimal lat,
            BigDecimal lng,
            int stepIndex,
            int totalSteps,
            Instant updatedAt
    ) {
    }

    public record SimulationStatusResponse(
            UUID routeId,
            UUID shipperId,
            boolean running,
            BigDecimal lat,
            BigDecimal lng,
            int stepIndex,
            int totalSteps,
            Instant updatedAt
    ) {
    }

    public record LiveGpsResponse(
            String trackingCode,
            String status,
            UUID shipperId,
            BigDecimal lat,
            BigDecimal lng,
            BigDecimal destinationLat,
            BigDecimal destinationLng,
            Instant updatedAt,
            boolean active
    ) {
    }
}
