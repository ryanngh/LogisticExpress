package com.ryan.logisticexpress.publicweb;

import com.ryan.logisticexpress.address.dto.AddressResponse;
import com.ryan.logisticexpress.auth.service.AuthService;
import com.ryan.logisticexpress.config.ShipmentLimitsProperties;
import com.ryan.logisticexpress.privacy.service.PhoneMaskingService;
import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.shipment.dto.ShipmentDetailResponse;
import com.ryan.logisticexpress.shipment.dto.ShipmentResponse;
import com.ryan.logisticexpress.shipment.dto.TrackingEventResponse;
import com.ryan.logisticexpress.shipment.enums.FailureReasonCode;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.exceptions.ShipmentNotFoundException;
import com.ryan.logisticexpress.shipment.service.ShipmentService;
import com.ryan.logisticexpress.user.enums.Role;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.ResponseBody;

import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

@Controller
@RequiredArgsConstructor
public class PublicPageController {

    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final DateTimeFormatter VN_DATE_TIME = DateTimeFormatter.ofPattern("dd/MM/yyyy · HH:mm")
            .withZone(VN_ZONE);

    private static final ShipmentLimitsProperties DEFAULT_LIMITS = new ShipmentLimitsProperties();

    private final ShipmentService shipmentService;
    private final AuthService authService;
    private final PhoneMaskingService phoneMaskingService;

    @Autowired(required = false)
    private ShipmentLimitsProperties shipmentLimitsProperties;

    private ShipmentLimitsProperties limits() {
        return shipmentLimitsProperties != null ? shipmentLimitsProperties : DEFAULT_LIMITS;
    }

    @GetMapping("/track")
    public String trackPage(Authentication authentication, Model model) {
        populateHeaderAuth(authentication, model);
        model.addAttribute("initialCode", "");
        model.addAttribute("activePublicNav", "track");
        return "public/track";
    }

    @GetMapping("/track/quote")
    public String quotePage(Authentication authentication, Model model) {
        populateHeaderAuth(authentication, model);
        model.addAttribute("activePublicNav", "quote");
        model.addAttribute("shipmentLimits", limits());
        return "public/quote";
    }

    @GetMapping("/track/{trackingCode}")
    public String trackWithCode(@PathVariable String trackingCode, Authentication authentication, Model model) {
        populateHeaderAuth(authentication, model);
        String cleanCode = StringUtils.hasText(trackingCode) ? trackingCode.trim().toUpperCase() : "";
        model.addAttribute("initialCode", cleanCode);
        model.addAttribute("activePublicNav", "track");
        return "public/track";
    }

    @GetMapping("/api/public/track/{trackingCode}")
    @ResponseBody
    public ResponseEntity<?> lookupPublicTracking(@PathVariable String trackingCode) {
        String cleanCode = StringUtils.hasText(trackingCode) ? trackingCode.trim().toUpperCase() : "";
        if (!StringUtils.hasText(cleanCode)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "code", "INVALID_TRACKING_CODE",
                    "message", "Vui lòng nhập mã vận đơn hợp lệ."
            ));
        }

        try {
            ShipmentDetailResponse detail = shipmentService.getPublicShipmentDetail(cleanCode);
            ShipmentResponse s = detail.shipment();

            List<TrackingEventResponse> eventsDesc = new ArrayList<>(detail.events());
            Collections.reverse(eventsDesc);

            List<PublicTrackingEvent> publicEvents = eventsDesc.stream()
                    .map(ev -> new PublicTrackingEvent(
                            ev.status() != null ? ev.status().name() : "",
                            ev.hubName(),
                            describePublicEvent(ev.status(), ev.reasonCode()),
                            ev.occurredAt() != null ? VN_DATE_TIME.format(ev.occurredAt()) : "—",
                            ev.occurredAt()
                    ))
                    .toList();

            PublicTrackingPayload payload = new PublicTrackingPayload(
                    s.trackingCode(),
                    s.serviceTypeCode(),
                    s.serviceTypeName(),
                    s.currentStatus() != null ? s.currentStatus().name() : "",
                    resolveStepIndex(s.currentStatus()),
                    formatRouteSummary(s.pickupAddress(), s.deliveryAddress()),
                    formatProvinceWard(s.pickupAddress()),
                    formatProvinceWard(s.deliveryAddress()),
                    maskNameOrDash(s.receiverName()),
                    maskPhoneOrDash(s.receiverPhone()),
                    s.chargeableWeightGram() != null ? s.chargeableWeightGram() : s.actualWeightGram(),
                    s.createdAt() != null ? VN_DATE_TIME.format(s.createdAt()) : "—",
                    s.deliveredAt() != null ? VN_DATE_TIME.format(s.deliveredAt()) : null,
                    publicEvents
            );
            return ResponseEntity.ok(payload);
        } catch (ShipmentNotFoundException ex) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of(
                    "code", "SHIPMENT_NOT_FOUND",
                    "message", "Không tìm thấy vận đơn với mã " + cleanCode
            ));
        }
    }

    private void populateHeaderAuth(Authentication authentication, Model model) {
        boolean authenticated = authentication != null
                && authentication.isAuthenticated()
                && authentication.getPrincipal() instanceof CustomUserDetails;
        model.addAttribute("isAuthenticated", authenticated);
        if (authenticated) {
            model.addAttribute("currentUsername", authentication.getName());
            Set<Role> roles = authentication.getAuthorities().stream()
                    .map(GrantedAuthority::getAuthority)
                    .map(auth -> {
                        try {
                            return Role.valueOf(auth);
                        } catch (IllegalArgumentException ex) {
                            return null;
                        }
                    })
                    .filter(role -> role != null)
                    .collect(Collectors.toSet());
            model.addAttribute("dashboardUrl", authService.determineRedirectUrl(roles));
        }
    }

    private int resolveStepIndex(ShipmentStatus status) {
        if (status == null) {
            return 1;
        }
        return switch (status) {
            case CREATED, PICKUP_ASSIGNED -> 1;
            case PICKED_UP -> 2;
            case AT_ORIGIN_HUB, IN_LINEHAUL, AT_DEST_HUB -> 3;
            case OUT_FOR_DELIVERY, DELIVERED -> 4;
            default -> 3;
        };
    }

    private String formatRouteSummary(AddressResponse pickup, AddressResponse delivery) {
        String from = pickup != null && StringUtils.hasText(pickup.provinceName()) ? pickup.provinceName() : "—";
        String to = delivery != null && StringUtils.hasText(delivery.provinceName()) ? delivery.provinceName() : "—";
        if (from.equals(to) && !"—".equals(from)) {
            return "Nội tỉnh · " + from;
        }
        return from + " → " + to;
    }

    private String formatProvinceWard(AddressResponse addr) {
        if (addr == null) {
            return "—";
        }
        List<String> parts = new ArrayList<>();
        if (StringUtils.hasText(addr.wardName())) {
            parts.add(addr.wardName());
        }
        if (StringUtils.hasText(addr.provinceName())) {
            parts.add(addr.provinceName());
        }
        return parts.isEmpty() ? "—" : String.join(", ", parts);
    }

    // Mask PII according to personal data protection policy
    private String maskNameOrDash(String name) {
        return StringUtils.hasText(name) ? phoneMaskingService.maskName(name) : "—";
    }

    private String maskPhoneOrDash(String phone) {
        return StringUtils.hasText(phone) ? phoneMaskingService.maskPhone(phone) : "—";
    }

    // Never expose raw tracking_events.note publicly (may contain PII, addresses, phone numbers, or COD adjustments).
    private String describePublicEvent(ShipmentStatus status, String reasonCode) {
        if (reasonCode != null && !reasonCode.isBlank()) {
            String code = reasonCode.trim().toUpperCase();
            switch (code) {
                case "CREATED" -> { return "Đơn hàng đã được khởi tạo trên hệ thống."; }
                case "PICKUP_ASSIGNED" -> { return "Đã phân công nhân viên đến lấy hàng."; }
                case "PICKED_UP" -> { return "Nhân viên đã lấy hàng thành công."; }
                case "HUB_INTAKE" -> { return "Kiện hàng đã nhập kho bưu cục."; }
                case "LINEHAUL_DISPATCH" -> { return "Kiện hàng đã xuất chuyến trung chuyển."; }
                case "TRANSIT_HUB_SCAN" -> { return "Kiện hàng đã qua trạm trung chuyển."; }
                case "MANIFEST_RECEIVED" -> { return "Bưu cục đã tiếp nhận kiện hàng từ bao trung chuyển."; }
                case "OUT_FOR_DELIVERY" -> { return "Nhân viên đang giao hàng tới người nhận."; }
                case "DELIVERED" -> { return "Giao hàng thành công."; }
                case "DELIVERY_RESCHEDULED" -> { return "Lịch hẹn giao hàng đã được cập nhật."; }
                case "COD_ADJUSTED" -> { return "Người gửi đã cập nhật thông tin đơn hàng."; }
                case "RESCUED", "REDELIVER_FINAL" -> { return "Kiện hàng đang được sắp xếp giao lại."; }
                case "SHOP_RETURN_REQUESTED", "RETURN_INITIATED", "MANIFEST_MISSING_EXCEPTION" -> { return "Đơn hàng đã được chuyển sang quy trình hoàn trả."; }
                case "MISSING_PARCEL_FOUND_AT_DEST", "MISSING_PARCEL_FOUND_AT_ORIGIN" -> { return "Kiện hàng đã được tìm thấy và cập nhật lại hành trình."; }
                case "RETURN_IN_TRANSIT" -> { return "Kiện hàng đang trên đường hoàn trả người gửi."; }
                case "RETURNED" -> { return "Kiện hàng đã hoàn trả thành công về người gửi."; }
                case "CANCELLED" -> { return "Đơn hàng đã bị hủy."; }
                case "REWEIGHED", "REWEIGH" -> { return "Kiện hàng đã được kiểm tra khối lượng tại bưu cục."; }
                default -> {
                    String mappedFailure = describeFailureReason(code);
                    if (mappedFailure != null) {
                        return mappedFailure;
                    }
                }
            }
        }
        if (status == null) {
            return "Cập nhật trạng thái vận đơn.";
        }
        return switch (status) {
            case CREATED -> "Đơn hàng đã được khởi tạo trên hệ thống.";
            case PICKUP_ASSIGNED -> "Đã phân công nhân viên đến lấy hàng.";
            case PICKED_UP -> "Nhân viên đã lấy hàng thành công.";
            case AT_ORIGIN_HUB -> "Kiện hàng đã nhập kho bưu cục gốc.";
            case IN_LINEHAUL -> "Kiện hàng đang được trung chuyển liên bưu cục.";
            case AT_DEST_HUB -> "Kiện hàng đã đến bưu cục phát hàng.";
            case OUT_FOR_DELIVERY -> "Nhân viên đang giao hàng tới người nhận.";
            case DELIVERED -> "Giao hàng thành công.";
            case DELIVERY_FAILED -> "Giao hàng chưa thành công.";
            case REFUSED -> "Người nhận từ chối nhận hàng.";
            case ON_HOLD_FOR_RETURN -> "Đơn hàng đang chờ xác nhận giao lại hoặc hoàn trả.";
            case RETURN_INITIATED -> "Đơn hàng đã được chuyển sang quy trình hoàn trả.";
            case IN_RETURN_TRANSIT -> "Kiện hàng đang trên đường hoàn trả người gửi.";
            case RETURNED -> "Kiện hàng đã hoàn trả thành công về người gửi.";
            case CANCELLED -> "Đơn hàng đã bị hủy.";
        };
    }

    private String describeFailureReason(String code) {
        try {
            FailureReasonCode parsed = FailureReasonCode.valueOf(code);
            return switch (parsed) {
                case RECEIVER_ABSENT -> "Người nhận tạm vắng khi giao hàng.";
                case CUSTOMER_UNREACHABLE -> "Chưa liên lạc được với người nhận.";
                case RESCHEDULE_REQUESTED -> "Người nhận hẹn giao vào thời điểm khác.";
                case WRONG_ADDRESS -> "Cần xác minh lại địa chỉ giao hàng.";
                case WRONG_PHONE -> "Cần xác minh lại số điện thoại liên hệ.";
                case RECEIVER_REFUSED -> "Người nhận từ chối nhận hàng.";
                case COD_DISPUTE -> "Cần xác minh lại thông tin đơn hàng.";
                case DAMAGED_PACKAGE -> "Kiện hàng đang được kiểm tra ngoại quan.";
                case INCOMPLETE_ORDER -> "Cần xác minh lại kiện hàng.";
                case OTHER -> "Chưa hoàn tất giao nhận, hệ thống đang xử lý.";
            };
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    public record PublicTrackingPayload(
            String trackingCode,
            String serviceTypeCode,
            String serviceTypeName,
            String currentStatus,
            int stepIndex,
            String routeSummary,
            String originArea,
            String destArea,
            String maskedReceiverName,
            String maskedReceiverPhone,
            Integer weightGram,
            String createdAtFormatted,
            String deliveredAtFormatted,
            List<PublicTrackingEvent> events
    ) {}

    public record PublicTrackingEvent(
            String status,
            String location,
            String note,
            String occurredAtFormatted,
            Instant occurredAt
    ) {}
}
