package com.ryan.logisticexpress.dispatch.service;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import com.google.ortools.Loader;
import com.google.ortools.constraintsolver.*;
import com.google.protobuf.Duration;
import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.address.service.AddressService;
import com.ryan.logisticexpress.analytics.service.OpsDashboardRealtimePublisher;
import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
import com.ryan.logisticexpress.common.exception.ResourceNotFoundException;
import com.ryan.logisticexpress.dispatch.dto.VrptwDtos.*;
import com.ryan.logisticexpress.dispatch.entity.DeliveryStop;
import com.ryan.logisticexpress.dispatch.entity.DispatchRoute;
import com.ryan.logisticexpress.dispatch.entity.OptimizationBatch;
import com.ryan.logisticexpress.dispatch.enums.RouteStatus;
import com.ryan.logisticexpress.dispatch.enums.StopStatus;
import com.ryan.logisticexpress.dispatch.repository.DeliveryStopRepository;
import com.ryan.logisticexpress.dispatch.repository.DispatchRouteRepository;
import com.ryan.logisticexpress.dispatch.repository.OptimizationBatchRepository;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import com.ryan.logisticexpress.hub.service.HubOperationService;
import com.ryan.logisticexpress.hub.service.HubScopeService;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.repository.ShipmentRepository;
import com.ryan.logisticexpress.user.entity.StaffProfile;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.enums.Status;
import com.ryan.logisticexpress.user.repository.UserRepository;
import com.ryan.logisticexpress.user.service.UserService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.*;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

@Slf4j
@Service
public class VrptwSolverService {

    public static final long PENALTY_EXPRESS = 1_000_000L;
    public static final long PENALTY_STANDARD = 100_000L;
    public static final int DEFAULT_MAX_WEIGHT_GRAM = 50_000;
    public static final int DEFAULT_MAX_ORDERS_PER_SHIFT = 30;
    public static final int MAX_SHIFT_MINUTES = 600;
    private static final int STOP_SERVICE_MINUTES = 5;
    private static final double HAVERSINE_DETOUR_FACTOR = 1.35;
    private static final double AVG_SPEED_KMH = 25.0;
    private static final double DEFAULT_LAT = 10.7769;
    private static final double DEFAULT_LNG = 106.7009;
    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final java.time.Duration MATRIX_CACHE_TTL = java.time.Duration.ofHours(1);
    private static volatile boolean nativeLoaded = false;

    private final Semaphore solverSemaphore = new Semaphore(2);
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(java.time.Duration.ofSeconds(2))
            .build();

    private final ShipmentRepository shipmentRepository;
    private final OptimizationBatchRepository optimizationBatchRepository;
    private final DispatchRouteRepository dispatchRouteRepository;
    private final DeliveryStopRepository deliveryStopRepository;
    private final HubOperationService hubOperationService;
    private final UserService userService;
    private final UserRepository userRepository;
    private final StringRedisTemplate redisTemplate;
    private final String osrmBaseUrl;
    private final OpsDashboardRealtimePublisher realtimePublisher;

    @Autowired(required = false)
    private HubScopeService hubScopeService;

    @Autowired(required = false)
    private AddressService addressService;

    public VrptwSolverService(
            ShipmentRepository shipmentRepository,
            OptimizationBatchRepository optimizationBatchRepository,
            DispatchRouteRepository dispatchRouteRepository,
            DeliveryStopRepository deliveryStopRepository,
            HubOperationService hubOperationService,
            UserService userService,
            UserRepository userRepository,
            StringRedisTemplate redisTemplate,
            String osrmBaseUrl
    ) {
        this(
                shipmentRepository,
                optimizationBatchRepository,
                dispatchRouteRepository,
                deliveryStopRepository,
                hubOperationService,
                userService,
                userRepository,
                redisTemplate,
                osrmBaseUrl,
                null
        );
    }

    @Autowired
    public VrptwSolverService(
            ShipmentRepository shipmentRepository,
            OptimizationBatchRepository optimizationBatchRepository,
            DispatchRouteRepository dispatchRouteRepository,
            DeliveryStopRepository deliveryStopRepository,
            HubOperationService hubOperationService,
            UserService userService,
            UserRepository userRepository,
            @Autowired(required = false) StringRedisTemplate redisTemplate,
            @Value("${app.routing.osrm-url}") String osrmBaseUrl,
            @Autowired(required = false) OpsDashboardRealtimePublisher realtimePublisher
    ) {
        this.shipmentRepository = shipmentRepository;
        this.optimizationBatchRepository = optimizationBatchRepository;
        this.dispatchRouteRepository = dispatchRouteRepository;
        this.deliveryStopRepository = deliveryStopRepository;
        this.hubOperationService = hubOperationService;
        this.userService = userService;
        this.userRepository = userRepository;
        this.redisTemplate = redisTemplate;
        this.osrmBaseUrl = osrmBaseUrl != null ? osrmBaseUrl.trim() : "";
        this.realtimePublisher = realtimePublisher;
    }

    @Transactional(readOnly = true)
    public VrptwPreviewResponse getPreview(UUID hubId, UUID actorUserId) {
        User actor = userService.getUserEntityById(actorUserId);
        Hub hub = resolveTargetHub(actor, hubId);
        List<Shipment> candidates = loadOptimizableShipments(hub.getId());
        List<User> shippers = resolveAvailableShippers(hub.getId(), null);

        int missingCoords = 0;
        for (Shipment s : candidates) {
            if (resolveShipmentCoordsStrict(s) == null) {
                missingCoords++;
            }
        }
        int totalWeightCap = shippers.stream().mapToInt(this::resolveMaxWeightGram).sum();
        int totalOrderCap = shippers.stream().mapToInt(this::resolveMaxOrders).sum();
        List<ShipperCapacitySummaryDto> shipperDtos = shippers.stream()
                .map(u -> {
                    String fullName = u.getProfile() != null ? u.getProfile().getFullName() : u.getUsername();
                    String plate = u.getStaffProfile() != null ? u.getStaffProfile().getVehiclePlate() : null;
                    return new ShipperCapacitySummaryDto(
                            u.getId(),
                            u.getUsername(),
                            fullName,
                            plate,
                            resolveMaxWeightGram(u),
                            resolveMaxOrders(u)
                    );
                })
                .toList();

        return new VrptwPreviewResponse(
                hub.getId(),
                hub.getCode(),
                hub.getName(),
                hub.getLat(),
                hub.getLng(),
                candidates.size(),
                missingCoords,
                shippers.size(),
                totalWeightCap,
                totalOrderCap,
                buildWardClusters(candidates),
                shipperDtos
        );
    }

    @Transactional(readOnly = true)
    public List<WardClusterDto> clusterPendingShipmentsByWard(UUID hubId, UUID actorUserId) {
        User actor = userService.getUserEntityById(actorUserId);
        Hub hub = resolveTargetHub(actor, hubId);
        List<Shipment> candidates = loadOptimizableShipments(hub.getId());
        return buildWardClusters(candidates);
    }

    @Transactional
    public OptimizationBatchResponse optimizeRoutes(OptimizeDispatchRequest request, UUID actorUserId) {
        User actor = userService.getUserEntityById(actorUserId);
        Hub hub = resolveTargetHub(actor, request != null ? request.hubId() : null);
        if (hub.getLat() == null || hub.getLng() == null) {
            throw new BadRequestException("HUB_MISSING_COORDINATES",
                    "Hub " + hub.getCode() + " chưa có tọa độ GPS, vui lòng cập nhật trước khi tối ưu");
        }
        LocalDate routeDate = (request != null && request.routeDate() != null)
                ? request.routeDate() : LocalDate.now(VN_ZONE);
        LocalTime shiftStart = (request != null && request.shiftStartTime() != null)
                ? request.shiftStartTime() : LocalTime.of(8, 0);

        List<Shipment> candidates = loadOptimizableShipments(hub.getId());
        if (candidates.isEmpty()) {
            throw new BadRequestException("NO_SHIPMENTS_AT_HUB", "No AT_DEST_HUB shipments available for optimization");
        }

        if (addressService != null) {
            addressService.regeocodeStaleAddresses(
                    candidates.stream().map(Shipment::getDeliveryAddress).toList(),
                    25
            );
        }

        List<User> shippers = resolveAvailableShippers(hub.getId(), request != null ? request.shipperIds() : null);
        if (shippers.isEmpty()) {
            throw new BadRequestException("NO_SHIPPERS_AVAILABLE", "No active shippers available at hub " + hub.getCode());
        }

        List<WardClusterDto> clusters = buildWardClusters(candidates);
        int shiftStartMin = shiftStart.getHour() * 60 + shiftStart.getMinute();
        int maxFleetWeightGram = shippers.stream().mapToInt(this::resolveMaxWeightGram).max().orElse(DEFAULT_MAX_WEIGHT_GRAM);

        PreparationResult prep = prepareStopNodes(candidates, shiftStart, shiftStartMin, maxFleetWeightGram);
        List<StopNode> stopNodes = prep.stopNodes;
        double[] hubCoords = resolveHubCoords(hub);

        SolverOutput solverOutput;
        BigDecimal baselineDistanceKm;
        DistanceDurationMatrix matrix = null;
        if (stopNodes.isEmpty()) {
            List<UUID> allPreIds = prep.preUnassigned.stream().map(UnassignedShipmentDto::shipmentId).toList();
            baselineDistanceKm = BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);
            solverOutput = new SolverOutput(
                    "INFEASIBLE",
                    BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP),
                    0,
                    allPreIds.size(),
                    0,
                    0,
                    0,
                    List.of(),
                    allPreIds
            );
        } else {
            List<double[]> allCoords = new ArrayList<>(stopNodes.size() + 1);
            allCoords.add(hubCoords);
            for (StopNode node : stopNodes) {
                allCoords.add(new double[]{node.lat, node.lng});
            }
            matrix = computeOrLoadMatrix(allCoords);
            baselineDistanceKm = computeBaselineDistanceKm(stopNodes, shippers, matrix);
            solverOutput = solveWithBoundedExecutor(stopNodes, shippers, matrix, prep.preUnassigned.size());
        }

        List<UnassignedShipmentDto> allUnassigned = new ArrayList<>(prep.preUnassigned);
        for (UUID droppedId : solverOutput.unassignedShipmentIds) {
            if (prep.preUnassignedIds.contains(droppedId)) {
                continue;
            }
            StopNode droppedNode = prep.nodeByShipmentId.get(droppedId);
            Shipment sh = prep.shipmentById.get(droppedId);
            if (sh != null) {
                UnassignedReason reason = classifySolverDroppedReason(droppedNode, matrix);
                allUnassigned.add(toUnassignedDto(sh, shiftStart, reason.code(), reason.message()));
            }
        }

        int totalUnassigned = allUnassigned.size();
        String finalStatus = determineBatchSolverStatus(solverOutput.solverStatus, solverOutput.assignedOrders, totalUnassigned);
        List<UUID> allUnassignedIds = allUnassigned.stream().map(UnassignedShipmentDto::shipmentId).toList();
        List<String> warnings = buildConstraintWarnings(allUnassigned, solverOutput.timeWindowViolations, candidates.size(), solverOutput.assignedOrders);

        OptimizationBatch batch = optimizationBatchRepository.save(OptimizationBatch.builder()
                .hub(hub)
                .routeDate(routeDate)
                .solverStatus(finalStatus)
                .baselineDistanceKm(baselineDistanceKm)
                .optimizedDistanceKm(solverOutput.optimizedDistanceKm)
                .assignedOrders(solverOutput.assignedOrders)
                .unassignedOrders(totalUnassigned)
                .vehiclesUsed(solverOutput.vehiclesUsed)
                .totalDurationMinutes(solverOutput.totalDurationMinutes)
                .timeWindowViolations(solverOutput.timeWindowViolations)
                .shiftStartTime(shiftStart.toString())
                .unassignedShipmentsJson(allUnassigned.isEmpty() ? null : serializeUnassigned(allUnassigned))
                .createdBy(actor)
                .build());

        List<PlannedRouteDto> routeDtos = new ArrayList<>();
        for (SolvedVehicleRoute solvedRoute : solverOutput.routes) {
            User shipper = shippers.get(solvedRoute.vehicleIndex);
            BigDecimal routeKm = BigDecimal.valueOf(solvedRoute.distanceMeters / 1000.0)
                    .setScale(2, RoundingMode.HALF_UP);
            int totalParcels = solvedRoute.stops.stream().mapToInt(s -> s.node.shipments.size()).sum();
            int totalWeight = solvedRoute.stops.stream().mapToInt(s -> s.node.weightGram).sum();

            DispatchRoute route = dispatchRouteRepository.save(DispatchRoute.builder()
                    .optimizationBatchId(batch.getId())
                    .hub(hub)
                    .shipper(shipper)
                    .routeDate(routeDate)
                    .status(RouteStatus.PLANNED)
                    .optimizedDistanceKm(routeKm)
                    .totalParcels(totalParcels)
                    .totalWeightGram(totalWeight)
                    .build());

            List<PlannedStopDto> stopDtos = new ArrayList<>();
            int seq = 1;
            for (SolvedStop solvedStop : solvedRoute.stops) {
                for (Shipment s : solvedStop.node.shipments) {
                    int absEnd = Math.min(1439, shiftStartMin + solvedStop.node.windowEnd);
                    int absStart = Math.min(absEnd - 1, Math.max(0, shiftStartMin + solvedStop.node.windowStart));
                    DeliveryStop savedStop = deliveryStopRepository.save(DeliveryStop.builder()
                            .route(route)
                            .shipment(s)
                            .stopSequence(seq++)
                            .plannedEtaMinutes(solvedStop.etaMinutes)
                            .timeWindowStartMin(absStart)
                            .timeWindowEndMin(absEnd)
                            .stopStatus(StopStatus.PENDING)
                            .build());
                    stopDtos.add(toPlannedStopDto(savedStop, solvedStop.node, shiftStart));
                }
            }

            routeDtos.add(toPlannedRouteDto(route, shipper, hub, solvedRoute.durationMinutes, shiftStart, stopDtos));
        }

        if (realtimePublisher != null) {
            realtimePublisher.publishDispatchUpdated(
                    "VRPTW_OPTIMIZED",
                    hub.getId(),
                    actor.getRoles().stream().findFirst().map(Role::name).orElse("ROLE_DISPATCHER"),
                    "Tối ưu VRPTW tại " + hub.getCode() + ": " + solverOutput.assignedOrders + "/" + candidates.size() + " đơn (" + finalStatus + ")"
            );
        }

        return OptimizationBatchResponse.fromSummary(
                batch,
                BigDecimal.valueOf(hubCoords[0]).setScale(6, RoundingMode.HALF_UP),
                BigDecimal.valueOf(hubCoords[1]).setScale(6, RoundingMode.HALF_UP),
                clusters,
                routeDtos,
                allUnassignedIds,
                shiftStart.toString(),
                allUnassigned,
                warnings
        );
    }

    @Transactional(readOnly = true)
    public List<OptimizationBatchResponse> listBatches(UUID hubId, LocalDate routeDate, UUID actorUserId) {
        User actor = userService.getUserEntityById(actorUserId);
        Hub hub = resolveTargetHub(actor, hubId);
        List<OptimizationBatch> batches = routeDate != null
                ? optimizationBatchRepository.findByHubIdAndRouteDateOrderByCreatedAtDesc(hub.getId(), routeDate)
                : optimizationBatchRepository.findTop10ByHubIdOrderByCreatedAtDesc(hub.getId());
        double[] hubCoords = resolveHubCoords(hub);
        return batches.stream()
                .map(b -> OptimizationBatchResponse.fromSummary(
                        b,
                        BigDecimal.valueOf(hubCoords[0]).setScale(6, RoundingMode.HALF_UP),
                        BigDecimal.valueOf(hubCoords[1]).setScale(6, RoundingMode.HALF_UP),
                        List.of(),
                        List.of(),
                        List.of()
                ))
                .toList();
    }

    @Transactional(readOnly = true)
    public OptimizationBatchResponse getBatch(UUID batchId, UUID actorUserId) {
        OptimizationBatch batch = optimizationBatchRepository.findById(batchId)
                .orElseThrow(() -> new ResourceNotFoundException("BATCH_NOT_FOUND", "Optimization batch not found"));
        User actor = userService.getUserEntityById(actorUserId);
        assertHubAccess(actor, batch.getHub());

        double[] hubCoords = resolveHubCoords(batch.getHub());
        List<DispatchRoute> routes = dispatchRouteRepository.findByOptimizationBatchIdOrderByIdAsc(batchId);
        List<UUID> routeIds = routes.stream().map(DispatchRoute::getId).toList();
        Map<UUID, List<DeliveryStop>> stopsByRoute = routeIds.isEmpty()
                ? Map.of()
                : deliveryStopRepository.findByRouteIdInOrderByStopSequenceAsc(routeIds).stream()
                        .collect(Collectors.groupingBy(s -> s.getRoute().getId()));

        LocalTime shiftStart = parseShiftStart(batch.getShiftStartTime());
        List<PlannedRouteDto> routeDtos = new ArrayList<>();
        List<Shipment> batchShipments = new ArrayList<>();
        for (DispatchRoute route : routes) {
            List<DeliveryStop> stops = stopsByRoute.getOrDefault(route.getId(), List.of());
            int maxEta = stops.stream()
                    .map(DeliveryStop::getPlannedEtaMinutes)
                    .filter(Objects::nonNull)
                    .max(Integer::compareTo)
                    .orElse(0);
            int estimatedReturnLegMin = 0;
            if (!stops.isEmpty()) {
                double[] lastCoords = resolveShipmentCoords(stops.get(stops.size() - 1).getShipment(), hubCoords);
                double returnKm = haversineKm(lastCoords[0], lastCoords[1], hubCoords[0], hubCoords[1]) * HAVERSINE_DETOUR_FACTOR;
                estimatedReturnLegMin = Math.max(1, (int) Math.round((returnKm / AVG_SPEED_KMH) * 60.0));
            }
            int roundTripDuration = maxEta > 0 ? (maxEta + STOP_SERVICE_MINUTES + estimatedReturnLegMin) : 0;

            List<PlannedStopDto> stopDtos = stops.stream()
                    .map(stop -> {
                        Shipment sh = stop.getShipment();
                        batchShipments.add(sh);
                        double[] coords = resolveShipmentCoords(sh, hubCoords);
                        String wardCode = sh.getDeliveryAddress() != null && sh.getDeliveryAddress().getWard() != null
                                ? sh.getDeliveryAddress().getWard().getCode() : null;
                        String wardName = sh.getDeliveryAddress() != null && sh.getDeliveryAddress().getWard() != null
                                ? sh.getDeliveryAddress().getWard().getName() : null;
                        String addrSummary = sh.getDeliveryAddress() != null
                                ? sh.getDeliveryAddress().getStreetDetail() : "";
                        return new PlannedStopDto(
                                stop.getId(),
                                sh.getId(),
                                sh.getTrackingCode(),
                                stop.getStopSequence(),
                                stop.getPlannedEtaMinutes(),
                                formatEtaLabel(shiftStart, stop.getPlannedEtaMinutes()),
                                stop.getTimeWindowStartMin(),
                                stop.getTimeWindowEndMin(),
                                wardCode,
                                sh.getServiceType().getCode(),
                                BigDecimal.valueOf(coords[0]).setScale(6, RoundingMode.HALF_UP),
                                BigDecimal.valueOf(coords[1]).setScale(6, RoundingMode.HALF_UP),
                                addrSummary,
                                sh.getChargeableWeightGram(),
                                sh.getReceiverName(),
                                wardName,
                                formatWindowLabel(shiftStart, stop.getTimeWindowStartMin(), stop.getTimeWindowEndMin()),
                                stop.getStopStatus().name()
                        );
                    })
                    .toList();
            routeDtos.add(toPlannedRouteDto(route, route.getShipper(), batch.getHub(), roundTripDuration, shiftStart, stopDtos));
        }

        List<UnassignedShipmentDto> unassigned = deserializeUnassigned(batch.getUnassignedShipmentsJson());
        List<UUID> unassignedIds = unassigned.stream().map(UnassignedShipmentDto::shipmentId).toList();
        int assignedCount = batch.getAssignedOrders() != null ? batch.getAssignedOrders() : 0;
        int violationsCount = batch.getTimeWindowViolations() != null ? batch.getTimeWindowViolations() : 0;
        List<String> warnings;
        if (!unassigned.isEmpty()) {
            warnings = buildConstraintWarnings(unassigned, violationsCount, assignedCount + unassigned.size(), assignedCount);
        } else {
            warnings = new ArrayList<>();
            if (batch.getUnassignedOrders() != null && batch.getUnassignedOrders() > 0) {
                warnings.add("Có " + batch.getUnassignedOrders() + " đơn chưa được phân bổ trong lô tối ưu này.");
            }
            if (violationsCount > 0) {
                warnings.add("Phát hiện " + violationsCount + " vi phạm khung giờ giao hàng.");
            }
        }

        return OptimizationBatchResponse.fromSummary(
                batch,
                BigDecimal.valueOf(hubCoords[0]).setScale(6, RoundingMode.HALF_UP),
                BigDecimal.valueOf(hubCoords[1]).setScale(6, RoundingMode.HALF_UP),
                buildWardClusters(batchShipments),
                routeDtos,
                unassignedIds,
                shiftStart.toString(),
                unassigned,
                warnings
        );
    }

    private LocalTime parseShiftStart(String raw) {
        if (raw == null || raw.isBlank()) {
            return LocalTime.of(8, 0);
        }
        try {
            return LocalTime.parse(raw.trim());
        } catch (Exception ex) {
            return LocalTime.of(8, 0);
        }
    }

    private String serializeUnassigned(List<UnassignedShipmentDto> list) {
        try {
            return objectMapper.writeValueAsString(list);
        } catch (Exception ex) {
            log.warn("Failed to serialize unassigned shipments JSON: {}", ex.getMessage());
            return null;
        }
    }

    private List<UnassignedShipmentDto> deserializeUnassigned(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            return Arrays.asList(objectMapper.readValue(json, UnassignedShipmentDto[].class));
        } catch (Exception ex) {
            log.warn("Failed to deserialize unassigned shipments JSON: {}", ex.getMessage());
            return List.of();
        }
    }

    private SolverOutput solveWithBoundedExecutor(
            List<StopNode> stopNodes,
            List<User> shippers,
            DistanceDurationMatrix matrix,
            int preUnassignedCount
    ) {
        try {
            if (!solverSemaphore.tryAcquire(5, TimeUnit.SECONDS)) {
                throw new BadRequestException("SOLVER_BUSY", "Route optimizer is busy; please retry shortly");
            }
            try {
                return runOrToolsVrptw(stopNodes, shippers, matrix, preUnassignedCount);
            } finally {
                solverSemaphore.release();
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Route optimization interrupted", ex);
        }
    }

    private SolverOutput runOrToolsVrptw(
            List<StopNode> stopNodes,
            List<User> shippers,
            DistanceDurationMatrix matrix,
            int preUnassignedCount
    ) {
        ensureNativeLoaded();
        int nodeCount = stopNodes.size() + 1;
        int vehicleCount = shippers.size();

        RoutingIndexManager manager = new RoutingIndexManager(nodeCount, vehicleCount, 0);
        RoutingModel routing = new RoutingModel(manager);

        final int distanceCallback = routing.registerTransitCallback((long fromIndex, long toIndex) -> {
            int fromNode = manager.indexToNode(fromIndex);
            int toNode = manager.indexToNode(toIndex);
            return matrix.distanceMeters[fromNode][toNode];
        });
        routing.setArcCostEvaluatorOfAllVehicles(distanceCallback);

        // Dimension 1: WeightCapacity (gram)
        long[] weightDemands = new long[nodeCount];
        long[] orderDemands = new long[nodeCount];
        for (int i = 0; i < stopNodes.size(); i++) {
            weightDemands[i + 1] = stopNodes.get(i).weightGram;
            orderDemands[i + 1] = stopNodes.get(i).shipments.size();
        }
        final int weightCallback = routing.registerUnaryTransitCallback(
                (long fromIndex) -> weightDemands[manager.indexToNode(fromIndex)]);
        long[] vehicleWeightCaps = shippers.stream()
                .mapToLong(u -> resolveMaxWeightGram(u))
                .toArray();
        routing.addDimensionWithVehicleCapacity(weightCallback, 0L, vehicleWeightCaps, true, "WeightCapacity");

        // Dimension 2: OrderCountCapacity
        final int orderCallback = routing.registerUnaryTransitCallback(
                (long fromIndex) -> orderDemands[manager.indexToNode(fromIndex)]);
        long[] vehicleOrderCaps = shippers.stream()
                .mapToLong(u -> resolveMaxOrders(u))
                .toArray();
        routing.addDimensionWithVehicleCapacity(orderCallback, 0L, vehicleOrderCaps, true, "OrderCountCapacity");

        // Dimension 3: Time (minutes, shift capped at 600 min including return to Hub)
        final int timeCallback = routing.registerTransitCallback((long fromIndex, long toIndex) -> {
            int fromNode = manager.indexToNode(fromIndex);
            int toNode = manager.indexToNode(toIndex);
            long travel = matrix.durationMinutes[fromNode][toNode];
            long service = fromNode == 0 ? 0L : STOP_SERVICE_MINUTES;
            return travel + service;
        });
        routing.addDimension(timeCallback, MAX_SHIFT_MINUTES, MAX_SHIFT_MINUTES, true, "Time");
        RoutingDimension timeDimension = routing.getMutableDimension("Time");

        for (int i = 0; i < stopNodes.size(); i++) {
            StopNode node = stopNodes.get(i);
            long index = manager.nodeToIndex(i + 1);
            timeDimension.cumulVar(index).setRange(node.windowStart, node.windowEnd);
            routing.addDisjunction(new long[]{index}, node.penalty);
        }
        for (int v = 0; v < vehicleCount; v++) {
            timeDimension.cumulVar(routing.end(v)).setMax(MAX_SHIFT_MINUTES);
        }

        RoutingSearchParameters searchParameters = main.defaultRoutingSearchParameters()
                .toBuilder()
                .setFirstSolutionStrategy(FirstSolutionStrategy.Value.PATH_CHEAPEST_ARC)
                .setLocalSearchMetaheuristic(LocalSearchMetaheuristic.Value.GUIDED_LOCAL_SEARCH)
                .setTimeLimit(Duration.newBuilder().setSeconds(3).build())
                .build();

        Assignment solution = routing.solveWithParameters(searchParameters);
        if (solution == null) {
            List<UUID> allIds = stopNodes.stream().flatMap(n -> n.shipments.stream()).map(Shipment::getId).toList();
            return new SolverOutput("INFEASIBLE", BigDecimal.ZERO, 0, allIds.size(), 0, 0, 0, List.of(), allIds);
        }

        List<SolvedVehicleRoute> solvedRoutes = new ArrayList<>();
        Set<Integer> assignedNodeIndices = new HashSet<>();
        long totalMeters = 0L;
        int assignedOrders = 0;
        int totalDurationMin = 0;
        int violations = 0;

        for (int v = 0; v < vehicleCount; v++) {
            long index = routing.start(v);
            long routeMeters = 0L;
            List<SolvedStop> vehicleStops = new ArrayList<>();

            while (!routing.isEnd(index)) {
                int nodeIndex = manager.indexToNode(index);
                long nextIndex = solution.value(routing.nextVar(index));
                int nextNode = manager.indexToNode(nextIndex);
                routeMeters += matrix.distanceMeters[nodeIndex][nextNode];

                if (nodeIndex > 0) {
                    StopNode stopNode = stopNodes.get(nodeIndex - 1);
                    int eta = (int) solution.min(timeDimension.cumulVar(index));
                    if (eta < stopNode.windowStart || eta > stopNode.windowEnd) {
                        violations++;
                    }
                    vehicleStops.add(new SolvedStop(stopNode, eta));
                    assignedNodeIndices.add(nodeIndex);
                    assignedOrders += stopNode.shipments.size();
                }
                index = nextIndex;
            }

            int endDuration = (int) solution.min(timeDimension.cumulVar(index));
            if (!vehicleStops.isEmpty()) {
                if (endDuration > MAX_SHIFT_MINUTES) {
                    violations++;
                }
                totalMeters += routeMeters;
                totalDurationMin = Math.max(totalDurationMin, endDuration);
                solvedRoutes.add(new SolvedVehicleRoute(v, routeMeters, endDuration, vehicleStops));
            }
        }

        List<UUID> unassignedIds = new ArrayList<>();
        for (int i = 0; i < stopNodes.size(); i++) {
            if (!assignedNodeIndices.contains(i + 1)) {
                stopNodes.get(i).shipments.forEach(s -> unassignedIds.add(s.getId()));
            }
        }

        BigDecimal optimizedKm = BigDecimal.valueOf(totalMeters / 1000.0).setScale(2, RoundingMode.HALF_UP);
        String statusStr = determineBatchSolverStatus(
                routing.status() == 1 ? "OPTIMAL" : "FEASIBLE",
                assignedOrders,
                unassignedIds.size() + preUnassignedCount
        );
        return new SolverOutput(
                statusStr,
                optimizedKm,
                assignedOrders,
                unassignedIds.size(),
                solvedRoutes.size(),
                totalDurationMin,
                violations,
                solvedRoutes,
                unassignedIds
        );
    }

    private BigDecimal computeBaselineDistanceKm(
            List<StopNode> stopNodes,
            List<User> shippers,
            DistanceDurationMatrix matrix
    ) {
        // Group by ward_code, sort sequentially by first shipment's tracking_code, rotate vehicle on capacity cut
        List<StopNode> ordered = new ArrayList<>(stopNodes);
        ordered.sort(Comparator
                .comparing((StopNode n) -> n.wardCode != null ? n.wardCode : "ZZZZ")
                .thenComparing(n -> n.shipments.get(0).getTrackingCode()));

        long totalMeters = 0L;
        int shipperIdx = 0;
        int currentWeight = 0;
        int currentOrders = 0;
        int prevNode = 0;

        for (StopNode node : ordered) {
            User shipper = shippers.get(shipperIdx % shippers.size());
            int maxW = resolveMaxWeightGram(shipper);
            int maxO = resolveMaxOrders(shipper);

            boolean exceeds = (currentOrders > 0) &&
                    (currentWeight + node.weightGram > maxW || currentOrders + node.shipments.size() > maxO);
            if (exceeds) {
                totalMeters += matrix.distanceMeters[prevNode][0];
                prevNode = 0;
                currentWeight = 0;
                currentOrders = 0;
                shipperIdx++;
            }

            totalMeters += matrix.distanceMeters[prevNode][node.matrixIndex];
            prevNode = node.matrixIndex;
            currentWeight += node.weightGram;
            currentOrders += node.shipments.size();
        }
        if (prevNode != 0) {
            totalMeters += matrix.distanceMeters[prevNode][0];
        }
        return BigDecimal.valueOf(totalMeters / 1000.0).setScale(2, RoundingMode.HALF_UP);
    }

    private DistanceDurationMatrix computeOrLoadMatrix(List<double[]> coords) {
        String cacheKey = buildMatrixCacheKey(coords);
        if (redisTemplate != null && cacheKey != null) {
            try {
                String cached = redisTemplate.opsForValue().get(cacheKey);
                if (cached != null && !cached.isBlank()) {
                    return objectMapper.readValue(cached, DistanceDurationMatrix.class);
                }
            } catch (Exception ex) {
                log.warn("Redis matrix cache read failed, computing directly: {}", ex.getMessage());
            }
        }

        DistanceDurationMatrix matrix = tryOsrmMatrix(coords);
        if (matrix == null) {
            matrix = computeHaversineMatrix(coords);
        }

        if (redisTemplate != null && cacheKey != null) {
            try {
                redisTemplate.opsForValue().set(cacheKey, objectMapper.writeValueAsString(matrix), MATRIX_CACHE_TTL);
            } catch (Exception ex) {
                log.warn("Redis matrix cache write failed: {}", ex.getMessage());
            }
        }
        return matrix;
    }

    private DistanceDurationMatrix tryOsrmMatrix(List<double[]> coords) {
        if (osrmBaseUrl.isEmpty() || coords.size() > 100) {
            return null;
        }
        try {
            String coordStr = coords.stream()
                    .map(c -> String.format(Locale.US, "%.6f,%.6f", c[1], c[0]))
                    .collect(Collectors.joining(";"));
            String url = osrmBaseUrl.replaceAll("/+$", "") + "/table/v1/driving/" + coordStr
                    + "?annotations=distance,duration";
            HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                    .timeout(java.time.Duration.ofSeconds(2))
                    .GET()
                    .build();
            HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() != 200) {
                return null;
            }
            JsonNode root = objectMapper.readTree(resp.body());
            if (!"Ok".equalsIgnoreCase(root.path("code").asText())) {
                return null;
            }
            JsonNode distances = root.path("distances");
            JsonNode durations = root.path("durations");
            int n = coords.size();
            long[][] distM = new long[n][n];
            int[][] durMin = new int[n][n];
            for (int i = 0; i < n; i++) {
                for (int j = 0; j < n; j++) {
                    distM[i][j] = Math.round(distances.get(i).get(j).asDouble(0.0));
                    durMin[i][j] = (int) Math.round(durations.get(i).get(j).asDouble(0.0) / 60.0);
                }
            }
            return new DistanceDurationMatrix(distM, durMin);
        } catch (Exception ex) {
            log.debug("OSRM unavailable ({}), falling back to Haversine", ex.getMessage());
            return null;
        }
    }

    private DistanceDurationMatrix computeHaversineMatrix(List<double[]> coords) {
        int n = coords.size();
        long[][] distM = new long[n][n];
        int[][] durMin = new int[n][n];
        for (int i = 0; i < n; i++) {
            for (int j = 0; j < n; j++) {
                if (i == j) {
                    continue;
                }
                double km = haversineKm(coords.get(i)[0], coords.get(i)[1], coords.get(j)[0], coords.get(j)[1])
                        * HAVERSINE_DETOUR_FACTOR;
                long meters = Math.max(50L, Math.round(km * 1000.0));
                int mins = Math.max(1, (int) Math.round((km / AVG_SPEED_KMH) * 60.0));
                distM[i][j] = meters;
                durMin[i][j] = mins;
            }
        }
        return new DistanceDurationMatrix(distM, durMin);
    }

    private static double haversineKm(double lat1, double lng1, double lat2, double lng2) {
        double r = 6371.0;
        double dLat = Math.toRadians(lat2 - lat1);
        double dLng = Math.toRadians(lng2 - lng1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return r * 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1.0 - a));
    }

    private List<Shipment> loadOptimizableShipments(UUID hubId) {
        List<Shipment> atHub = shipmentRepository.findByDestHubIdAndCurrentStatus(hubId, ShipmentStatus.AT_DEST_HUB);
        List<Shipment> result = new ArrayList<>();
        for (Shipment s : atHub) {
            if (deliveryStopRepository.findByShipmentIdAndStopStatusIn(
                    s.getId(), List.of(StopStatus.PENDING, StopStatus.ARRIVED)).isEmpty()) {
                result.add(s);
            }
        }
        return result;
    }

    private List<User> resolveAvailableShippers(UUID hubId, List<UUID> requestedShipperIds) {
        List<User> hubShippers = userRepository.findStaffByHubAndRole(hubId, Role.ROLE_SHIPPER).stream()
                .filter(u -> u.getStatus() == Status.ACTIVE)
                .toList();
        if (requestedShipperIds == null || requestedShipperIds.isEmpty()) {
            return hubShippers;
        }
        Set<UUID> requested = new HashSet<>(requestedShipperIds);
        return hubShippers.stream().filter(u -> requested.contains(u.getId())).toList();
    }

    private PreparationResult prepareStopNodes(
            List<Shipment> shipments,
            LocalTime shiftStart,
            int shiftStartMin,
            int maxFleetWeightGram
    ) {
        List<UnassignedShipmentDto> preUnassigned = new ArrayList<>();
        Set<UUID> preUnassignedIds = new HashSet<>();
        Map<UUID, Shipment> shipmentById = new LinkedHashMap<>();
        List<ValidatedOrder> validOrders = new ArrayList<>();

        for (Shipment s : shipments) {
            shipmentById.put(s.getId(), s);
            double[] coords = resolveShipmentCoordsStrict(s);
            if (coords == null) {
                preUnassigned.add(toUnassignedDto(s, shiftStart, "MISSING_COORDINATES",
                        "Địa chỉ giao hàng chưa có tọa độ GPS (Vĩ độ/Kinh độ) và Phường/Xã chưa có tọa độ tâm."));
                preUnassignedIds.add(s.getId());
                continue;
            }
            if (s.getChargeableWeightGram() > maxFleetWeightGram) {
                preUnassigned.add(toUnassignedDto(s, shiftStart, "EXCEEDS_VEHICLE_CAPACITY",
                        "Khối lượng " + s.getChargeableWeightGram() + "g vượt quá tải trọng tối đa của phương tiện (" + maxFleetWeightGram + "g)."));
                preUnassignedIds.add(s.getId());
                continue;
            }
            int winStart = 0;
            int winEnd = MAX_SHIFT_MINUTES;
            if (s.getDeliveryTimeWindowStart() != null) {
                winStart = Math.max(0, s.getDeliveryTimeWindowStart() - shiftStartMin);
            }
            if (s.getDeliveryTimeWindowEnd() != null) {
                winEnd = s.getDeliveryTimeWindowEnd() - shiftStartMin;
            }
            if (winEnd < 0 || winStart > MAX_SHIFT_MINUTES || winStart > winEnd) {
                preUnassigned.add(toUnassignedDto(s, shiftStart, "TIME_WINDOW_OUTSIDE_SHIFT",
                        "Khung giờ hẹn giao nằm ngoài ca làm việc (" + shiftStart + " – " + shiftStart.plusMinutes(MAX_SHIFT_MINUTES) + ")."));
                preUnassignedIds.add(s.getId());
                continue;
            }
            winEnd = Math.min(MAX_SHIFT_MINUTES, winEnd);
            validOrders.add(new ValidatedOrder(s, coords, winStart, winEnd));
        }

        // Consolidate shipments sharing deliveryAddress AND overlapping time windows
        Map<UUID, List<ValidatedOrder>> byAddress = new LinkedHashMap<>();
        for (ValidatedOrder vo : validOrders) {
            UUID addrId = vo.shipment.getDeliveryAddress() != null
                    ? vo.shipment.getDeliveryAddress().getId()
                    : vo.shipment.getId();
            byAddress.computeIfAbsent(addrId, k -> new ArrayList<>()).add(vo);
        }

        List<StopNode> nodes = new ArrayList<>();
        Map<UUID, StopNode> nodeByShipmentId = new LinkedHashMap<>();
        int matrixIdx = 1;

        for (List<ValidatedOrder> addrGroup : byAddress.values()) {
            List<List<ValidatedOrder>> buckets = new ArrayList<>();
            for (ValidatedOrder vo : addrGroup) {
                boolean placed = false;
                for (List<ValidatedOrder> bucket : buckets) {
                    int bStart = bucket.stream().mapToInt(x -> x.winStart).max().orElse(0);
                    int bEnd = bucket.stream().mapToInt(x -> x.winEnd).min().orElse(MAX_SHIFT_MINUTES);
                    int nextStart = Math.max(bStart, vo.winStart);
                    int nextEnd = Math.min(bEnd, vo.winEnd);
                    int bucketWeight = bucket.stream().mapToInt(x -> x.shipment.getChargeableWeightGram()).sum();
                    if (nextStart <= nextEnd && bucketWeight + vo.shipment.getChargeableWeightGram() <= maxFleetWeightGram) {
                        bucket.add(vo);
                        placed = true;
                        break;
                    }
                }
                if (!placed) {
                    List<ValidatedOrder> nb = new ArrayList<>();
                    nb.add(vo);
                    buckets.add(nb);
                }
            }

            for (List<ValidatedOrder> bucket : buckets) {
                List<Shipment> group = bucket.stream().map(x -> x.shipment).toList();
                Shipment first = group.get(0);
                double[] coords = bucket.get(0).coords;
                int weightGram = group.stream().mapToInt(Shipment::getChargeableWeightGram).sum();
                boolean hasExpress = group.stream().anyMatch(
                        s -> s.getServiceType() != null && "EXPRESS".equalsIgnoreCase(s.getServiceType().getCode()));
                long penalty = hasExpress ? PENALTY_EXPRESS : PENALTY_STANDARD;
                int winStart = bucket.stream().mapToInt(x -> x.winStart).max().orElse(0);
                int winEnd = bucket.stream().mapToInt(x -> x.winEnd).min().orElse(MAX_SHIFT_MINUTES);
                String wardCode = first.getDeliveryAddress() != null && first.getDeliveryAddress().getWard() != null
                        ? first.getDeliveryAddress().getWard().getCode() : "UNKNOWN";

                StopNode node = new StopNode(matrixIdx++, group, weightGram, penalty, winStart, winEnd,
                        coords[0], coords[1], wardCode);
                nodes.add(node);
                for (Shipment sh : group) {
                    nodeByShipmentId.put(sh.getId(), node);
                }
            }
        }

        return new PreparationResult(nodes, preUnassigned, preUnassignedIds, nodeByShipmentId, shipmentById);
    }

    private double[] resolveShipmentCoordsStrict(Shipment s) {
        Address addr = s.getDeliveryAddress();
        if (addr != null) {
            if (addr.getLat() != null && addr.getLng() != null) {
                return new double[]{addr.getLat().doubleValue(), addr.getLng().doubleValue()};
            }
            if (addr.getWard() != null && addr.getWard().getCenterLat() != null && addr.getWard().getCenterLng() != null) {
                return new double[]{addr.getWard().getCenterLat().doubleValue(), addr.getWard().getCenterLng().doubleValue()};
            }
        }
        return null;
    }

    private String determineBatchSolverStatus(String rawStatus, int assignedOrders, int totalUnassigned) {
        if (assignedOrders == 0) {
            return "INFEASIBLE";
        }
        if (totalUnassigned > 0) {
            return "PARTIAL";
        }
        return "OPTIMAL".equals(rawStatus) ? "OPTIMAL" : "FEASIBLE";
    }

    private UnassignedReason classifySolverDroppedReason(StopNode node, DistanceDurationMatrix matrix) {
        if (node != null && matrix != null && node.matrixIndex < matrix.durationMinutes.length) {
            int travelFromDepot = matrix.durationMinutes[0][node.matrixIndex];
            if (travelFromDepot > node.windowEnd) {
                return new UnassignedReason("TIME_WINDOW_CONFLICT",
                        "Thời gian di chuyển từ Hub (" + travelFromDepot + " phút) vượt quá hạn cuối khung giờ giao (" + node.windowEnd + " phút).");
            }
            if (node.windowStart > 0 || node.windowEnd < MAX_SHIFT_MINUTES) {
                return new UnassignedReason("TIME_WINDOW_CONFLICT",
                        "Không đủ quỹ thời gian đáp ứng khung giờ hẹn giao cùng các điểm dừng khác trong ca.");
            }
        }
        return new UnassignedReason("CAPACITY_OR_SHIFT_LIMIT",
                "Vượt quá tổng tải trọng, số đơn tối đa/ca hoặc thời lượng ca (600 phút) của đội xe hiện có.");
    }

    private List<String> buildConstraintWarnings(
            List<UnassignedShipmentDto> unassigned,
            int timeWindowViolations,
            int totalCandidates,
            int assignedOrders
    ) {
        List<String> warnings = new ArrayList<>();
        long missingCoordCount = unassigned.stream().filter(u -> "MISSING_COORDINATES".equals(u.reasonCode())).count();
        long twCount = unassigned.stream().filter(u -> "TIME_WINDOW_OUTSIDE_SHIFT".equals(u.reasonCode()) || "TIME_WINDOW_CONFLICT".equals(u.reasonCode())).count();
        long capCount = unassigned.stream().filter(u -> "EXCEEDS_VEHICLE_CAPACITY".equals(u.reasonCode()) || "CAPACITY_OR_SHIFT_LIMIT".equals(u.reasonCode())).count();

        if (missingCoordCount > 0) {
            warnings.add(missingCoordCount + " đơn chưa có tọa độ GPS nên không thể đưa vào tuyến.");
        }
        if (twCount > 0) {
            warnings.add(twCount + " đơn không thỏa mãn ràng buộc khung giờ giao hàng trong ca.");
        }
        if (capCount > 0) {
            warnings.add(capCount + " đơn bị loại do vượt tải trọng hoặc định mức đơn/ca của đội xe.");
        }
        if (timeWindowViolations > 0) {
            warnings.add("Phát hiện " + timeWindowViolations + " điểm dừng vi phạm khung giờ giao.");
        }
        if (assignedOrders == 0 && totalCandidates > 0 && warnings.isEmpty()) {
            warnings.add("Không tìm được phương án phân tuyến khả thi với cấu hình đội xe hiện tại.");
        }
        return warnings;
    }

    private UnassignedShipmentDto toUnassignedDto(Shipment s, LocalTime shiftStart, String code, String msg) {
        String wardName = s.getDeliveryAddress() != null && s.getDeliveryAddress().getWard() != null
                ? s.getDeliveryAddress().getWard().getName() : "Chưa xác định";
        String addrSummary = s.getDeliveryAddress() != null ? s.getDeliveryAddress().getStreetDetail() : "";
        String twLabel = formatRawWindowLabel(s.getDeliveryTimeWindowStart(), s.getDeliveryTimeWindowEnd());
        return new UnassignedShipmentDto(
                s.getId(),
                s.getTrackingCode(),
                s.getChargeableWeightGram(),
                s.getServiceType() != null ? s.getServiceType().getCode() : "STANDARD",
                wardName,
                addrSummary,
                twLabel,
                code,
                msg
        );
    }

    private List<WardClusterDto> buildWardClusters(List<Shipment> shipments) {
        Map<String, List<Shipment>> byWard = new TreeMap<>();
        for (Shipment s : shipments) {
            String wardCode = (s.getDeliveryAddress() != null && s.getDeliveryAddress().getWard() != null)
                    ? s.getDeliveryAddress().getWard().getCode() : "UNKNOWN";
            byWard.computeIfAbsent(wardCode, k -> new ArrayList<>()).add(s);
        }
        List<WardClusterDto> clusters = new ArrayList<>();
        for (Map.Entry<String, List<Shipment>> entry : byWard.entrySet()) {
            List<Shipment> list = entry.getValue();
            Shipment first = list.get(0);
            String wardName = (first.getDeliveryAddress() != null && first.getDeliveryAddress().getWard() != null)
                    ? first.getDeliveryAddress().getWard().getName() : "Chưa xác định";
            int totalWeight = list.stream().mapToInt(Shipment::getChargeableWeightGram).sum();
            clusters.add(new WardClusterDto(
                    entry.getKey(),
                    wardName,
                    list.size(),
                    totalWeight,
                    list.stream().map(Shipment::getId).toList()
            ));
        }
        return clusters;
    }

    private Hub resolveTargetHub(User actor, UUID requestedHubId) {
        if (hubScopeService != null) {
            return hubScopeService.resolveOperableLocalHub(actor, requestedHubId);
        }
        UUID staffHubId = actor.getStaffProfile() != null ? actor.getStaffProfile().getHubId() : null;
        if (!actor.hasRole(Role.ROLE_ADMIN)) {
            if (staffHubId == null) {
                throw new ForbiddenException("HUB_NOT_ASSIGNED", "Tài khoản điều phối chưa được gán Hub.");
            }
            if (requestedHubId != null && !requestedHubId.equals(staffHubId)) {
                throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to this hub");
            }
            Hub assigned = hubOperationService.getHubOrThrow(staffHubId);
            if (assigned.getLevel() != HubLevel.LOCAL_POST_OFFICE) {
                throw new ForbiddenException("LOCAL_HUB_REQUIRED", "VRPTW chỉ áp dụng cho Bưu cục địa phương.");
            }
            return assigned;
        }
        UUID targetHubId = requestedHubId != null ? requestedHubId : staffHubId;
        if (targetHubId == null) {
            throw new BadRequestException("MISSING_HUB", "Hub ID is required");
        }
        return hubOperationService.getHubOrThrow(targetHubId);
    }

    private void assertHubAccess(User actor, Hub hub) {
        if (hubScopeService != null) {
            hubScopeService.assertCanOperateLocalHub(actor, hub);
            return;
        }
        if (actor.hasRole(Role.ROLE_ADMIN)) {
            return;
        }
        UUID staffHubId = actor.getStaffProfile() != null ? actor.getStaffProfile().getHubId() : null;
        if (staffHubId == null) {
            throw new ForbiddenException("HUB_NOT_ASSIGNED", "Tài khoản điều phối chưa được gán Hub.");
        }
        if (hub == null || !staffHubId.equals(hub.getId())) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to this hub");
        }
        if (hub.getLevel() != HubLevel.LOCAL_POST_OFFICE) {
            throw new ForbiddenException("LOCAL_HUB_REQUIRED", "VRPTW chỉ áp dụng cho Bưu cục địa phương.");
        }
    }

    private int resolveMaxWeightGram(User shipper) {
        StaffProfile sp = shipper.getStaffProfile();
        return (sp != null && sp.getMaxCapacityGram() != null && sp.getMaxCapacityGram() > 0)
                ? sp.getMaxCapacityGram() : DEFAULT_MAX_WEIGHT_GRAM;
    }

    private int resolveMaxOrders(User shipper) {
        StaffProfile sp = shipper.getStaffProfile();
        return (sp != null && sp.getMaxOrdersPerShift() != null && sp.getMaxOrdersPerShift() > 0)
                ? sp.getMaxOrdersPerShift() : DEFAULT_MAX_ORDERS_PER_SHIFT;
    }

    private double[] resolveHubCoords(Hub hub) {
        if (hub.getLat() != null && hub.getLng() != null) {
            return new double[]{hub.getLat().doubleValue(), hub.getLng().doubleValue()};
        }
        return new double[]{DEFAULT_LAT, DEFAULT_LNG};
    }

    private double[] resolveShipmentCoords(Shipment s, double[] fallback) {
        Address addr = s.getDeliveryAddress();
        if (addr != null) {
            if (addr.getLat() != null && addr.getLng() != null) {
                return new double[]{addr.getLat().doubleValue(), addr.getLng().doubleValue()};
            }
            if (addr.getWard() != null && addr.getWard().getCenterLat() != null && addr.getWard().getCenterLng() != null) {
                return new double[]{addr.getWard().getCenterLat().doubleValue(), addr.getWard().getCenterLng().doubleValue()};
            }
        }
        return fallback;
    }

    private PlannedStopDto toPlannedStopDto(DeliveryStop stop, StopNode node, LocalTime shiftStart) {
        Shipment s = stop.getShipment();
        String wardName = s.getDeliveryAddress() != null && s.getDeliveryAddress().getWard() != null
                ? s.getDeliveryAddress().getWard().getName() : null;
        return new PlannedStopDto(
                stop.getId(),
                s.getId(),
                s.getTrackingCode(),
                stop.getStopSequence(),
                stop.getPlannedEtaMinutes(),
                formatEtaLabel(shiftStart, stop.getPlannedEtaMinutes()),
                stop.getTimeWindowStartMin(),
                stop.getTimeWindowEndMin(),
                node.wardCode,
                s.getServiceType().getCode(),
                BigDecimal.valueOf(node.lat).setScale(6, RoundingMode.HALF_UP),
                BigDecimal.valueOf(node.lng).setScale(6, RoundingMode.HALF_UP),
                s.getDeliveryAddress() != null ? s.getDeliveryAddress().getStreetDetail() : "",
                s.getChargeableWeightGram(),
                s.getReceiverName(),
                wardName,
                formatWindowLabel(shiftStart, stop.getTimeWindowStartMin(), stop.getTimeWindowEndMin()),
                stop.getStopStatus().name()
        );
    }

    private PlannedRouteDto toPlannedRouteDto(
            DispatchRoute route,
            User shipper,
            Hub hub,
            int durationMin,
            LocalTime shiftStart,
            List<PlannedStopDto> stops
    ) {
        String fullName = shipper.getProfile() != null ? shipper.getProfile().getFullName() : shipper.getUsername();
        String plate = shipper.getStaffProfile() != null ? shipper.getStaffProfile().getVehiclePlate() : null;
        return new PlannedRouteDto(
                route.getId(),
                shipper.getId(),
                shipper.getUsername(),
                fullName,
                plate,
                route.getStatus(),
                route.getOptimizedDistanceKm(),
                route.getTotalParcels(),
                route.getTotalWeightGram(),
                durationMin,
                stops,
                resolveMaxWeightGram(shipper),
                resolveMaxOrders(shipper),
                hub != null ? hub.getCode() : "",
                hub != null ? hub.getName() : "",
                formatEtaLabel(shiftStart, durationMin > 0 ? durationMin : null)
        );
    }

    private String formatWindowLabel(LocalTime shiftStart, Integer absStart, Integer absEnd) {
        if (absStart == null && absEnd == null) {
            return "Cả ca";
        }
        int shiftStartMin = shiftStart.getHour() * 60 + shiftStart.getMinute();
        int shiftEndMin = Math.min(1439, shiftStartMin + MAX_SHIFT_MINUTES);
        int s = absStart != null ? absStart : shiftStartMin;
        int e = absEnd != null ? absEnd : shiftEndMin;
        if (s <= shiftStartMin && e >= shiftEndMin) {
            return "Cả ca";
        }
        return String.format(Locale.ROOT, "%02d:%02d–%02d:%02d", s / 60, s % 60, e / 60, e % 60);
    }

    private String formatRawWindowLabel(Integer rawStart, Integer rawEnd) {
        if (rawStart == null && rawEnd == null) {
            return "Cả ca";
        }
        int s = rawStart != null ? rawStart : 480;
        int e = rawEnd != null ? rawEnd : 1080;
        return String.format(Locale.ROOT, "%02d:%02d–%02d:%02d", s / 60, s % 60, e / 60, e % 60);
    }

    private String formatEtaLabel(LocalTime shiftStart, Integer etaMin) {
        if (etaMin == null) {
            return "--:--";
        }
        return shiftStart.plusMinutes(etaMin).toString();
    }

    private String buildMatrixCacheKey(List<double[]> coords) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            String raw = coords.stream()
                    .map(c -> String.format(Locale.US, "%.5f,%.5f", c[0], c[1]))
                    .collect(Collectors.joining("|"));
            byte[] hash = md.digest(raw.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder("vrptw:matrix:");
            for (int i = 0; i < 8; i++) {
                hex.append(String.format("%02x", hash[i]));
            }
            return hex.toString();
        } catch (Exception ex) {
            return null;
        }
    }

    private static void ensureNativeLoaded() {
        if (!nativeLoaded) {
            synchronized (VrptwSolverService.class) {
                if (!nativeLoaded) {
                    Loader.loadNativeLibraries();
                    nativeLoaded = true;
                }
            }
        }
    }

    private record StopNode(
            int matrixIndex,
            List<Shipment> shipments,
            int weightGram,
            long penalty,
            int windowStart,
            int windowEnd,
            double lat,
            double lng,
            String wardCode
    ) {
    }

    private record SolvedStop(StopNode node, int etaMinutes) {
    }

    private record SolvedVehicleRoute(int vehicleIndex, long distanceMeters, int durationMinutes, List<SolvedStop> stops) {
    }

    private record SolverOutput(
            String solverStatus,
            BigDecimal optimizedDistanceKm,
            int assignedOrders,
            int unassignedOrders,
            int vehiclesUsed,
            int totalDurationMinutes,
            int timeWindowViolations,
            List<SolvedVehicleRoute> routes,
            List<UUID> unassignedShipmentIds
    ) {
    }

    private record ValidatedOrder(Shipment shipment, double[] coords, int winStart, int winEnd) {
    }

    private record UnassignedReason(String code, String message) {
    }

    private record PreparationResult(
            List<StopNode> stopNodes,
            List<UnassignedShipmentDto> preUnassigned,
            Set<UUID> preUnassignedIds,
            Map<UUID, StopNode> nodeByShipmentId,
            Map<UUID, Shipment> shipmentById
    ) {
    }

    public record DistanceDurationMatrix(long[][] distanceMeters, int[][] durationMinutes) {
    }
}
