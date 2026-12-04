package com.ryan.logisticexpress.dispatch;

import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.service.HubOperationService;
import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.user.dto.StaffProfileResponse;
import com.ryan.logisticexpress.user.dto.StaffResponse;
import com.ryan.logisticexpress.user.service.UserService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.UUID;

@Controller
@RequestMapping("/shipper")
@RequiredArgsConstructor(onConstructor_ = @Autowired)
@Slf4j
public class ShipperPageController {

    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

    private final UserService userService;
    private final HubOperationService hubOperationService;

    @GetMapping({"", "/"})
    public String rootRedirect() {
        return "redirect:/shipper/tasks";
    }

    @GetMapping("/tasks")
    public String tasks(
            @RequestParam(required = false) String tab,
            @RequestParam(required = false) String date,
            @RequestParam(required = false) String open,
            Authentication auth,
            Model model
    ) {
        model.addAttribute("initialTab", normalizeTab(tab));
        model.addAttribute("initialDate", normalizeDate(date));
        model.addAttribute("initialOpenCode", open != null ? open.trim().toUpperCase() : "");
        return renderShipperPage("tasks", "shipper/tasks", auth, model);
    }

    @GetMapping("/map")
    public String routeMap(
            @RequestParam(required = false) String date,
            @RequestParam(required = false) String focus,
            Authentication auth,
            Model model
    ) {
        model.addAttribute("initialDate", normalizeDate(date));
        model.addAttribute("focusTrackingCode", focus != null ? focus.trim().toUpperCase() : "");
        return renderShipperPage("map", "shipper/map", auth, model);
    }

    @GetMapping("/cod")
    public String cod(
            @RequestParam(required = false) String tab,
            Authentication auth,
            Model model
    ) {
        String cleanTab = "ledger".equalsIgnoreCase(tab != null ? tab.trim() : "") ? "ledger" : "handovers";
        model.addAttribute("initialCodTab", cleanTab);
        return renderShipperPage("cod", "shipper/cod", auth, model);
    }

    @GetMapping("/profile")
    public String profile(Authentication auth, Model model) {
        return renderShipperPage("profile", "shipper/profile", auth, model);
    }

    private String renderShipperPage(String activeNav, String viewName, Authentication auth, Model model) {
        String username = auth != null ? auth.getName() : "shipper";
        String displayName = username;
        String email = "";
        String phone = "";
        String employeeCode = "—";
        String vehiclePlate = "Chưa gán xe";
        String hubCode = "—";
        String hubName = "Chưa gán Bưu cục";
        int maxCapacityKg = 50;
        int maxOrdersPerShift = 35;

        if (auth != null && auth.getPrincipal() instanceof CustomUserDetails userDetails) {
            UUID userId = userDetails.getId();
            if (StringUtils.hasText(userDetails.getEmail())) {
                email = userDetails.getEmail();
            }
            if (userId != null) {
                try {
                    StaffResponse staff = userService.getStaffById(userId);
                    if (staff != null) {
                        if (StringUtils.hasText(staff.fullName())) {
                            displayName = staff.fullName();
                        }
                        if (StringUtils.hasText(staff.phone())) {
                            phone = staff.phone();
                        }
                        if (StringUtils.hasText(staff.email())) {
                            email = staff.email();
                        }
                        StaffProfileResponse sp = staff.staffProfile();
                        if (sp != null) {
                            if (StringUtils.hasText(sp.employeeCode())) {
                                employeeCode = sp.employeeCode();
                            }
                            if (StringUtils.hasText(sp.vehiclePlate())) {
                                vehiclePlate = sp.vehiclePlate();
                            }
                            if (sp.maxCapacityGram() != null && sp.maxCapacityGram() > 0) {
                                maxCapacityKg = Math.max(1, Math.round(sp.maxCapacityGram() / 1000.0f));
                            }
                            if (sp.maxOrdersPerShift() != null && sp.maxOrdersPerShift() > 0) {
                                maxOrdersPerShift = sp.maxOrdersPerShift();
                            }
                            if (sp.hubId() != null && hubOperationService != null) {
                                try {
                                    Hub hub = hubOperationService.getHubOrThrow(sp.hubId());
                                    if (hub != null) {
                                        hubCode = hub.getCode();
                                        hubName = hub.getName();
                                    }
                                } catch (Exception hubEx) {
                                    log.debug("Hub lookup skipped for shipper {}: {}", username, hubEx.getMessage());
                                }
                            }
                        }
                    }
                } catch (Exception ex) {
                    log.debug("Fallback shipper identity for user {}: {}", username, ex.getMessage());
                }
            }
        }

        model.addAttribute("isAuthenticated", auth != null && auth.isAuthenticated());
        model.addAttribute("currentUsername", username);
        model.addAttribute("shipperDisplayName", displayName);
        model.addAttribute("shipperInitials", computeInitials(displayName));
        model.addAttribute("shipperEmail", email);
        model.addAttribute("shipperPhone", phone);
        model.addAttribute("employeeCode", employeeCode);
        model.addAttribute("vehiclePlate", vehiclePlate);
        model.addAttribute("hubCode", hubCode);
        model.addAttribute("hubName", hubName);
        model.addAttribute("maxCapacityKg", maxCapacityKg);
        model.addAttribute("maxOrdersPerShift", maxOrdersPerShift);
        model.addAttribute("todayIso", LocalDate.now(VN_ZONE).toString());
        model.addAttribute("activeNav", activeNav);
        return viewName;
    }

    private static String normalizeTab(String tab) {
        if (!StringUtils.hasText(tab)) {
            return "delivery";
        }
        String lower = tab.trim().toLowerCase();
        return switch (lower) {
            case "pickup", "return" -> lower;
            default -> "delivery";
        };
    }

    private static String normalizeDate(String rawDate) {
        if (!StringUtils.hasText(rawDate)) {
            return LocalDate.now(VN_ZONE).toString();
        }
        try {
            return LocalDate.parse(rawDate.trim()).toString();
        } catch (Exception ex) {
            return LocalDate.now(VN_ZONE).toString();
        }
    }

    private static String computeInitials(String name) {
        if (!StringUtils.hasText(name)) {
            return "TX";
        }
        String[] parts = name.trim().split("\\s+");
        if (parts.length == 1) {
            String single = parts[0].replaceAll("[^\\p{L}\\p{N}]", "");
            return single.length() >= 2
                    ? single.substring(0, 2).toUpperCase()
                    : (single.isEmpty() ? "TX" : single.toUpperCase());
        }
        char first = parts[0].charAt(0);
        char last = parts[parts.length - 1].charAt(0);
        return ("" + first + last).toUpperCase();
    }
}
