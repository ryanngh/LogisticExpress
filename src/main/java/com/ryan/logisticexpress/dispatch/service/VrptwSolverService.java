package com.ryan.logisticexpress.dispatch.service;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import com.google.ortools.Loader;
import com.google.ortools.constraintsolver.*;
import com.google.protobuf.Duration;
import com.ryan.logisticexpress.address.entity.Address;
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
import com.ryan.logisticexpress.hub.service.HubOperationService;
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
            @Value("${app.routing.osrm-url:}") String osrmBaseUrl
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
        LocalDate routeDate = (request != null && request.routeDate() != null)
                ? request.routeDate() : LocalDate.now(VN_ZONE);
        LocalTime shiftStart = (request != null && request.shiftStartTime() != null)
                ? request.shiftStartTime() : LocalTime.of(8, 0);

        List<Shipment> candidates = loadOptimizableShipments(hub.getId());
        if (candidates.isEmpty()) {
            throw new BadRequestException("NO_SHIPMENTS_AT_HUB", "No AT_DEST_HUB shipments available for optimization");
        }

        List<User> shippers = resolveAvailableShippers(hub.getId(), request != null ? request.shipperIds() : null);
        if (shippers.isEmpty()) {
            throw new BadRequestException("NO_SHIPPERS_AVAILABLE", "No active shippers available at hub " + hub.getCode());
        }

        List<WardClusterDto> clusters = buildWardClusters(candidates);
        int shiftStartMin = shiftStart.getHour() * 60 + shiftStart.getMinute();

        // Consolidate shipments sharing the same delivery_address_id into one solver stop node
        List<StopNode> stopNodes = consolidateByDeliveryAddress(candidates, shiftStartMin);
        double[] hubCoords = resolveHubCoords(hub);

        List<double[]> allCoords = new ArrayList<>(stopNodes.size() + 1);
        allCoords.add(hubCoords);
        for (StopNode node : stopNodes) {
            allCoords.add(new double[]{node.lat, node.lng});
        }

        DistanceDurationMatrix matrix = computeOrLoadMatrix(allCoords);
        BigDecimal baselineDistanceKm = computeBaselineDistanceKm(stopNodes, shippers, matrix);

        SolverOutput solverOutput = solveWithBoundedExecutor(stopNodes, shippers, matrix);

        OptimizationBatch batch = optimizationBatchRepository.save(OptimizationBatch.builder()
                .hub(hub)
                .routeDate(routeDate)
                .solverStatus(solverOutput.solverStatus)
                .baselineDistanceKm(baselineDistanceKm)
                .optimizedDistanceKm(solverOutput.optimizedDistanceKm)
                .assignedOrders(solverOutput.assignedOrders)
                .unassignedOrders(solverOutput.unassignedOrders)
                .vehiclesUsed(solverOutput.vehiclesUsed)
                .totalDurationMinutes(solverOutput.totalDurationMinutes)
                .timeWindowViolations(solverOutput.timeWindowViolations)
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
                    DeliveryStop savedStop = deliveryStopRepository.save(DeliveryStop.builder()
                            .route(route)
                            .shipment(s)
                            .stopSequence(seq++)
                            .plannedEtaMinutes(solvedStop.etaMinutes)
                            .timeWindowStartMin(solvedStop.node.windowStart)
                            .timeWindowEndMin(solvedStop.node.windowEnd)
                            .stopStatus(StopStatus.PENDING)
                            .build());
                    stopDtos.add(toPlannedStopDto(savedStop, solvedStop.node, shiftStart));
                }
            }

            routeDtos.add(toPlannedRouteDto(route, shipper, solvedRoute.durationMinutes, stopDtos));
        }

        return OptimizationBatchResponse.fromSummary(
                batch,
                BigDecimal.valueOf(hubCoords[0]).setScale(6, RoundingMode.HALF_UP),
                BigDecimal.valueOf(hubCoords[1]).setScale(6, RoundingMode.HALF_UP),
                clusters,
                routeDtos,
                solverOutput.unassignedShipmentIds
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

        LocalTime defaultShiftStart = LocalTime.of(8, 0);
        List<PlannedRouteDto> routeDtos = new ArrayList<>();
        for (DispatchRoute route : routes) {
            List<DeliveryStop> stops = stopsByRoute.getOrDefault(route.getId(), List.of());
            int maxEta = stops.stream()
                    .map(DeliveryStop::getPlannedEtaMinutes)
                    .filter(Objects::nonNull)
                    .max(Integer::compareTo)
                    .orElse(0);
            List<PlannedStopDto> stopDtos = stops.stream()
                    .map(stop -> {
                        Shipment sh = stop.getShipment();
                        double[] coords = resolveShipmentCoords(sh, hubCoords);
                        String wardCode = sh.getDeliveryAddress() != null && sh.getDeliveryAddress().getWard() != null
                                ? sh.getDeliveryAddress().getWard().getCode() : null;
                        String addrSummary = sh.getDeliveryAddress() != null
                                ? sh.getDeliveryAddress().getStreetDetail() : "";
                        return new PlannedStopDto(
                                stop.getId(),
                                sh.getId(),
                                sh.getTrackingCode(),
                                stop.getStopSequence(),
                                stop.getPlannedEtaMinutes(),
                                formatEtaLabel(defaultShiftStart, stop.getPlannedEtaMinutes()),
                                stop.getTimeWindowStartMin(),
                                stop.getTimeWindowEndMin(),
                                wardCode,
                                sh.getServiceType().getCode(),
                                BigDecimal.valueOf(coords[0]).setScale(6, RoundingMode.HALF_UP),
                                BigDecimal.valueOf(coords[1]).setScale(6, RoundingMode.HALF_UP),
                                addrSummary,
                                sh.getChargeableWeightGram()
                        );
                    })
                    .toList();
            routeDtos.add(toPlannedRouteDto(route, route.getShipper(), maxEta, stopDtos));
        }

        return OptimizationBatchResponse.fromSummary(
                batch,
                BigDecimal.valueOf(hubCoords[0]).setScale(6, RoundingMode.HALF_UP),
                BigDecimal.valueOf(hubCoords[1]).setScale(6, RoundingMode.HALF_UP),
                List.of(),
                routeDtos,
                List.of()
        );
    }

    private SolverOutput solveWithBoundedExecutor(
            List<StopNode> stopNodes,
            List<User> shippers,
            DistanceDurationMatrix matrix
    ) {
        try {
            if (!solverSemaphore.tryAcquire(5, TimeUnit.SECONDS)) {
                throw new BadRequestException("SOLVER_BUSY", "Route optimizer is busy; please retry shortly");
            }
            try {
                return runOrToolsVrptw(stopNodes, shippers, matrix);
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
            DistanceDurationMatrix matrix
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
        String statusStr = routing.status() == 1 ? "OPTIMAL" : "FEASIBLE";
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
        // Group by ward_code, sort sequentially by first shipment's tracking_code, cut by capacity/order limit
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
            if (shipperIdx >= shippers.size()) {
                break;
            }
            User shipper = shippers.get(shipperIdx);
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
                if (shipperIdx >= shippers.size()) {
                    break;
                }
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

    private List<StopNode> consolidateByDeliveryAddress(List<Shipment> shipments, int shiftStartMin) {
        Map<UUID, List<Shipment>> byAddress = new LinkedHashMap<>();
        for (Shipment s : shipments) {
            UUID addrId = s.getDeliveryAddress() != null ? s.getDeliveryAddress().getId() : s.getId();
            byAddress.computeIfAbsent(addrId, k -> new ArrayList<>()).add(s);
        }

        List<StopNode> nodes = new ArrayList<>();
        int matrixIdx = 1;
        for (List<Shipment> group : byAddress.values()) {
            Shipment first = group.get(0);
            double[] coords = resolveShipmentCoords(first, new double[]{DEFAULT_LAT, DEFAULT_LNG});
            int weightGram = group.stream().mapToInt(Shipment::getChargeableWeightGram).sum();
            boolean hasExpress = group.stream().anyMatch(
                    s -> s.getServiceType() != null && "EXPRESS".equalsIgnoreCase(s.getServiceType().getCode()));
            long penalty = hasExpress ? PENALTY_EXPRESS : PENALTY_STANDARD;

            int winStart = 0;
            int winEnd = MAX_SHIFT_MINUTES;
            for (Shipment s : group) {
                if (s.getDeliveryTimeWindowStart() != null) {
                    int rel = s.getDeliveryTimeWindowStart() >= shiftStartMin
                            ? s.getDeliveryTimeWindowStart() - shiftStartMin
                            : s.getDeliveryTimeWindowStart();
                    winStart = Math.max(winStart, Math.min(MAX_SHIFT_MINUTES, rel));
                }
                if (s.getDeliveryTimeWindowEnd() != null) {
                    int rel = s.getDeliveryTimeWindowEnd() >= shiftStartMin
                            ? s.getDeliveryTimeWindowEnd() - shiftStartMin
                            : s.getDeliveryTimeWindowEnd();
                    winEnd = Math.min(winEnd, Math.max(0, rel));
                }
            }
            if (winStart > winEnd) {
                winStart = 0;
                winEnd = MAX_SHIFT_MINUTES;
            }
            String wardCode = first.getDeliveryAddress() != null && first.getDeliveryAddress().getWard() != null
                    ? first.getDeliveryAddress().getWard().getCode() : "UNKNOWN";

            nodes.add(new StopNode(matrixIdx++, group, weightGram, penalty, winStart, winEnd,
                    coords[0], coords[1], wardCode));
        }
        return nodes;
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
        UUID staffHubId = actor.getStaffProfile() != null ? actor.getStaffProfile().getHubId() : null;
        if (staffHubId != null && !actor.hasRole(Role.ROLE_ADMIN)) {
            if (requestedHubId != null && !requestedHubId.equals(staffHubId)) {
                throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to this hub");
            }
            return hubOperationService.getHubOrThrow(staffHubId);
        }
        UUID targetHubId = requestedHubId != null ? requestedHubId : staffHubId;
        if (targetHubId == null) {
            throw new BadRequestException("MISSING_HUB", "Hub ID is required");
        }
        return hubOperationService.getHubOrThrow(targetHubId);
    }

    private void assertHubAccess(User actor, Hub hub) {
        if (actor.hasRole(Role.ROLE_ADMIN)) {
            return;
        }
        UUID staffHubId = actor.getStaffProfile() != null ? actor.getStaffProfile().getHubId() : null;
        if (staffHubId != null && hub != null && !staffHubId.equals(hub.getId())) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to this hub");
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
                s.getChargeableWeightGram()
        );
    }

    private PlannedRouteDto toPlannedRouteDto(DispatchRoute route, User shipper, int durationMin, List<PlannedStopDto> stops) {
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
                stops
        );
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

    public record DistanceDurationMatrix(long[][] distanceMeters, int[][] durationMinutes) {
    }
}
