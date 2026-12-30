package com.ryan.logisticexpress.config;

import com.ryan.logisticexpress.auth.exceptions.InvalidRefreshTokenException;
import com.ryan.logisticexpress.auth.exceptions.TooManyLoginAttemptsException;
import com.ryan.logisticexpress.common.exception.BaseException;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import com.ryan.logisticexpress.hub.service.HubScopeService;
import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.service.UserService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.ModelAndView;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.stream.Collectors;

@Slf4j
@ControllerAdvice
public class GlobalExceptionHandler {

    @Value("${app.cookie.secure}")
    private boolean cookieSecure;

    @Autowired(required = false)
    private HubScopeService hubScopeService;

    @Autowired(required = false)
    private UserService userService;

    public record ApiError(
            int status,
            String errorCode,
            String message,
            Instant timestamp,
            String path,
            Map<String, String> fieldErrors
    ) {
        public ApiError(int status, String errorCode, String message, Instant timestamp) {
            this(status, errorCode, message, timestamp, null, null);
        }
    }

    @ExceptionHandler(BaseException.class)
    public Object handleBaseException(BaseException ex, HttpServletRequest request) {
        if (ex instanceof InvalidRefreshTokenException && isApiRequest(request)) {
            ResponseCookie clearAccess = ResponseCookie.from("ACCESS_TOKEN", "")
                    .httpOnly(true)
                    .secure(cookieSecure)
                    .path("/")
                    .maxAge(0)
                    .sameSite("Lax")
                    .build();
            ResponseCookie clearRefresh = ResponseCookie.from("REFRESH_TOKEN", "")
                    .httpOnly(true)
                    .secure(cookieSecure)
                    .path("/auth")
                    .maxAge(0)
                    .sameSite("Strict")
                    .build();
            return ResponseEntity.status(ex.getStatus())
                    .header(HttpHeaders.SET_COOKIE, clearAccess.toString(), clearRefresh.toString())
                    .body(new ApiError(
                            ex.getStatus().value(),
                            ex.getErrorCode(),
                            ex.getMessage(),
                            Instant.now(),
                            request.getRequestURI(),
                            null
                    ));
        }
        if (ex instanceof TooManyLoginAttemptsException rateEx && isApiRequest(request)) {
            long retryAfter = rateEx.getRetryAfterSeconds();
            ResponseEntity.BodyBuilder builder = ResponseEntity.status(ex.getStatus());
            if (retryAfter > 0) {
                builder.header(HttpHeaders.RETRY_AFTER, String.valueOf(Math.max(1L, retryAfter)));
            }
            return builder.body(new ApiError(
                    ex.getStatus().value(),
                    ex.getErrorCode(),
                    ex.getMessage(),
                    Instant.now(),
                    request.getRequestURI(),
                    null
            ));
        }
        return buildResponse(request, ex.getStatus(), ex.getErrorCode(), ex.getMessage(), null);
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public Object handleValidation(MethodArgumentNotValidException ex, HttpServletRequest request) {
        Map<String, String> fieldErrors = new LinkedHashMap<>();
        ex.getBindingResult().getFieldErrors().forEach(err ->
                fieldErrors.putIfAbsent(err.getField(), err.getDefaultMessage() != null ? err.getDefaultMessage() : "Invalid value"));
        String msg = ex.getBindingResult().getFieldErrors().stream()
                .map(err -> err.getField() + ": " + err.getDefaultMessage())
                .collect(Collectors.joining("; "));
        return buildResponse(request, HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", msg, fieldErrors);
    }

    @ExceptionHandler(AccessDeniedException.class)
    public Object handleAccessDenied(AccessDeniedException ex, HttpServletRequest request) {
        return buildResponse(request, HttpStatus.FORBIDDEN, "FORBIDDEN", ex.getMessage(), null);
    }

    @ExceptionHandler(org.springframework.orm.ObjectOptimisticLockingFailureException.class)
    public Object handleOptimisticLock(org.springframework.orm.ObjectOptimisticLockingFailureException ex, HttpServletRequest request) {
        return buildResponse(request, HttpStatus.CONFLICT, "CONCURRENT_MODIFICATION", "Resource was modified concurrently. Please retry.", null);
    }

    @ExceptionHandler(NoResourceFoundException.class)
    public Object handleNoResourceFound(NoResourceFoundException ex, HttpServletRequest request) {
        return buildResponse(request, HttpStatus.NOT_FOUND, "RESOURCE_NOT_FOUND", "Không tìm thấy trang hoặc tài nguyên yêu cầu.", null);
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public Object handleMethodNotSupported(HttpRequestMethodNotSupportedException ex, HttpServletRequest request) {
        return buildResponse(request, HttpStatus.METHOD_NOT_ALLOWED, "METHOD_NOT_ALLOWED", ex.getMessage(), null);
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public Object handleTypeMismatch(MethodArgumentTypeMismatchException ex, HttpServletRequest request) {
        String msg = "Tham số '" + ex.getName() + "' không đúng định dạng.";
        return buildResponse(request, HttpStatus.BAD_REQUEST, "INVALID_PARAMETER", msg, null);
    }

    @ExceptionHandler(MissingServletRequestParameterException.class)
    public Object handleMissingParam(MissingServletRequestParameterException ex, HttpServletRequest request) {
        String msg = "Thiếu tham số bắt buộc '" + ex.getParameterName() + "'.";
        return buildResponse(request, HttpStatus.BAD_REQUEST, "MISSING_PARAMETER", msg, null);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public Object handleUnreadableBody(HttpMessageNotReadableException ex, HttpServletRequest request) {
        return buildResponse(request, HttpStatus.BAD_REQUEST, "INVALID_REQUEST_BODY", "Dữ liệu gửi lên không đúng định dạng JSON.", null);
    }

    @ExceptionHandler(Exception.class)
    public Object handleGeneral(Exception ex, HttpServletRequest request) {
        String method = request != null ? request.getMethod() : "UNKNOWN";
        String uri = request != null ? request.getRequestURI() : "UNKNOWN";
        log.error("Unhandled exception on {} {}", method, uri, ex);
        return buildResponse(
                request,
                HttpStatus.INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "Đã xảy ra lỗi hệ thống nội bộ. Vui lòng thử lại sau.",
                null
        );
    }

    private Object buildResponse(
            HttpServletRequest request,
            HttpStatus status,
            String errorCode,
            String message,
            Map<String, String> fieldErrors
    ) {
        if (isApiRequest(request)) {
            return ResponseEntity.status(status).body(new ApiError(
                    status.value(),
                    errorCode,
                    message,
                    Instant.now(),
                    request != null ? request.getRequestURI() : null,
                    fieldErrors
            ));
        }
        if (!isApiRequest(request) && status == HttpStatus.FORBIDDEN && isOpsPageWithOpsUser(request)) {
            Authentication auth = SecurityContextHolder.getContext().getAuthentication();
            java.util.List<String> roles = auth.getAuthorities().stream()
                    .map(a -> a.getAuthority().startsWith("ROLE_") ? a.getAuthority().substring(5) : a.getAuthority())
                    .toList();
            boolean isAdmin = roles.contains("ADMIN");
            boolean isDispatcher = roles.contains("DISPATCHER");
            boolean isAccountant = roles.contains("ACCOUNTANT");
            boolean isRegionalDispatcher = false;
            boolean isLocalDispatcher = false;
            boolean isHubAccountant = false;
            boolean isCentralAccountant = false;
            boolean hasAssignedOpsScope = isAdmin;
            if (!isAdmin && isAccountant && auth.getPrincipal() instanceof CustomUserDetails accCud && userService != null) {
                try {
                    UserService.FinanceAccess fa = userService.resolveFinanceAccess(accCud.getId());
                    isHubAccountant = fa.isHub();
                    isCentralAccountant = fa.isCentral();
                    hasAssignedOpsScope = true;
                } catch (Exception ignored) {
                    hasAssignedOpsScope = false;
                }
            } else if (!isAdmin && isDispatcher && auth.getPrincipal() instanceof CustomUserDetails cud
                    && userService != null && hubScopeService != null) {
                try {
                    User actor = userService.getUserEntityById(cud.getId());
                    Hub hub = hubScopeService.requireAssignedHub(actor);
                    isRegionalDispatcher = hub.getLevel() == HubLevel.REGIONAL_HUB;
                    isLocalDispatcher = hub.getLevel() == HubLevel.LOCAL_POST_OFFICE;
                    hasAssignedOpsScope = true;
                } catch (Exception ignored) {
                    hasAssignedOpsScope = false;
                }
            }
            String opsLandingUrl = !hasAssignedOpsScope
                    ? "/"
                    : (isAdmin
                        ? "/ops/dashboard"
                        : (isAccountant
                            ? "/ops/finance"
                            : (isRegionalDispatcher ? "/ops/hubs" : (isLocalDispatcher ? "/ops/fleet" : "/"))));
            ModelAndView mav = new ModelAndView("ops/403");
            mav.setStatus(HttpStatus.FORBIDDEN);
            mav.addObject("ops403Message", message);
            mav.addObject("activeNav", "");
            mav.addObject("currentUsername", auth.getName());
            mav.addObject("currentRoles", roles);
            mav.addObject("isAdminRole", isAdmin);
            mav.addObject("isAccountantRole", isAccountant);
            mav.addObject("isHubAccountant", isHubAccountant);
            mav.addObject("isCentralAccountant", isCentralAccountant);
            mav.addObject("isRegionalDispatcher", isRegionalDispatcher);
            mav.addObject("isLocalDispatcher", isLocalDispatcher);
            mav.addObject("opsLandingUrl", opsLandingUrl);
            mav.addObject("hasAssignedOpsScope", hasAssignedOpsScope);
            return mav;
        }
        ModelAndView mav = new ModelAndView("error");
        mav.setStatus(status);
        mav.addObject("status", status.value());
        mav.addObject("errorCode", errorCode);
        mav.addObject("message", message);
        return mav;
    }

    private boolean isOpsPageWithOpsUser(HttpServletRequest request) {
        String uri = request != null ? request.getRequestURI() : null;
        if (uri == null || !uri.startsWith("/ops")) {
            return false;
        }
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !auth.isAuthenticated()) {
            return false;
        }
        return auth.getAuthorities().stream()
                .map(a -> a.getAuthority())
                .anyMatch(r -> "ROLE_ADMIN".equals(r) || "ROLE_DISPATCHER".equals(r) || "ROLE_ACCOUNTANT".equals(r));
    }

    private boolean isApiRequest(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String accept = request.getHeader("Accept");
        return (uri != null && (uri.startsWith("/api/") || uri.startsWith("/auth/")))
                || (accept != null && accept.contains("application/json"));
    }
}
