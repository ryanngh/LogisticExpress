package com.ryan.logisticexpress.config;

import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.webmvc.error.ErrorController;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.servlet.ModelAndView;

import java.time.Instant;

@Controller
public class CustomErrorController implements ErrorController {

    @RequestMapping("/error")
    public Object handleError(HttpServletRequest request) {
        Object statusAttr = request.getAttribute(RequestDispatcher.ERROR_STATUS_CODE);
        Object uriAttr = request.getAttribute(RequestDispatcher.ERROR_REQUEST_URI);
        String path = uriAttr != null ? String.valueOf(uriAttr) : request.getRequestURI();

        HttpStatus httpStatus = HttpStatus.NOT_FOUND;
        if (statusAttr != null) {
            try {
                int code = Integer.parseInt(String.valueOf(statusAttr));
                HttpStatus resolved = HttpStatus.resolve(code);
                if (resolved != null && code != 999) {
                    httpStatus = resolved;
                }
            } catch (NumberFormatException ignored) {
                httpStatus = HttpStatus.NOT_FOUND;
            }
        }

        String errorCode = switch (httpStatus) {
            case BAD_REQUEST -> "BAD_REQUEST";
            case UNAUTHORIZED -> "UNAUTHORIZED";
            case FORBIDDEN -> "FORBIDDEN";
            case NOT_FOUND -> "RESOURCE_NOT_FOUND";
            case METHOD_NOT_ALLOWED -> "METHOD_NOT_ALLOWED";
            case TOO_MANY_REQUESTS -> "TOO_MANY_REQUESTS";
            default -> httpStatus.is5xxServerError() ? "INTERNAL_ERROR" : "HTTP_ERROR";
        };
        String message = switch (httpStatus) {
            case NOT_FOUND -> "Không tìm thấy trang hoặc tài nguyên yêu cầu.";
            case FORBIDDEN -> "Bạn không có quyền truy cập trang hoặc dữ liệu này.";
            case UNAUTHORIZED -> "Vui lòng đăng nhập để tiếp tục.";
            case BAD_REQUEST -> "Yêu cầu không hợp lệ.";
            case METHOD_NOT_ALLOWED -> "Phương thức HTTP không được hỗ trợ.";
            default -> httpStatus.is5xxServerError()
                    ? "Đã xảy ra lỗi hệ thống nội bộ. Vui lòng thử lại sau."
                    : "Yêu cầu không thể hoàn tất.";
        };

        String accept = request.getHeader("Accept");
        boolean wantsJson = (accept != null && accept.contains("application/json"))
                || (path != null && (path.startsWith("/api/") || path.startsWith("/auth/")));
        if (wantsJson) {
            return ResponseEntity.status(httpStatus).body(new GlobalExceptionHandler.ApiError(
                    httpStatus.value(),
                    errorCode,
                    message,
                    Instant.now(),
                    path,
                    null
            ));
        }

        ModelAndView mav = new ModelAndView("error");
        mav.setStatus(httpStatus);
        mav.addObject("status", httpStatus.value());
        mav.addObject("errorCode", errorCode);
        mav.addObject("message", message);
        return mav;
    }
}
