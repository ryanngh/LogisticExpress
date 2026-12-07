package com.ryan.logisticexpress.config;

import com.ryan.logisticexpress.dispatch.service.RouteSimulatorService;
import com.ryan.logisticexpress.security.CustomUserDetails;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.config.ChannelRegistration;
import org.springframework.messaging.simp.config.MessageBrokerRegistry;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.Authentication;
import org.springframework.util.StringUtils;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.config.annotation.EnableWebSocketMessageBroker;
import org.springframework.web.socket.config.annotation.StompEndpointRegistry;
import org.springframework.web.socket.config.annotation.WebSocketMessageBrokerConfigurer;
import org.springframework.web.socket.server.HandshakeInterceptor;

import java.security.Principal;
import java.util.Arrays;
import java.util.Map;
import java.util.Set;

@Configuration
@EnableWebSocketMessageBroker
public class WebSocketConfig implements WebSocketMessageBrokerConfigurer {

    private static final String TRACKING_TOPIC_PREFIX = "/topic/tracking/";
    private static final String GPS_TOPIC_SUFFIX = "/gps";
    public static final String OPS_DASHBOARD_TOPIC = "/topic/ops/dashboard";
    private static final Set<String> OPS_DASHBOARD_ROLES = Set.of("ROLE_ADMIN", "ROLE_DISPATCHER", "ROLE_ACCOUNTANT");

    private final String[] allowedOrigins;
    private final ObjectProvider<RouteSimulatorService> routeSimulatorProvider;

    public WebSocketConfig(
            @Value("${app.websocket.allowed-origins}") String allowedOriginsConfig,
            ObjectProvider<RouteSimulatorService> routeSimulatorProvider
    ) {
        this.allowedOrigins = parseAllowedOrigins(allowedOriginsConfig);
        this.routeSimulatorProvider = routeSimulatorProvider;
    }

    public static String[] parseAllowedOrigins(String raw) {
        String[] origins = Arrays.stream((raw != null ? raw : "").split(","))
                .map(String::trim)
                .filter(StringUtils::hasText)
                .toArray(String[]::new);
        if (origins.length == 0) {
            throw new IllegalStateException("WebSocket allowed origins must not be empty");
        }
        for (String origin : origins) {
            if ("*".equals(origin) || origin.contains("*")) {
                throw new IllegalStateException("Wildcard origin '*' is forbidden for WebSocket endpoints");
            }
        }
        return origins;
    }

    public String[] getAllowedOrigins() {
        return Arrays.copyOf(allowedOrigins, allowedOrigins.length);
    }

    @Override
    public void configureMessageBroker(MessageBrokerRegistry registry) {
        registry.enableSimpleBroker("/topic", "/queue");
        registry.setApplicationDestinationPrefixes("/app");
        registry.setUserDestinationPrefix("/user");
    }

    @Override
    public void registerStompEndpoints(StompEndpointRegistry registry) {
        registry.addEndpoint("/ws")
                .setAllowedOrigins(allowedOrigins)
                .addInterceptors(new RejectQueryTokenHandshakeInterceptor())
                .withSockJS();
    }

    @Override
    public void configureClientInboundChannel(ChannelRegistration registration) {
        registration.interceptors(new TrackingSubscriptionAuthInterceptor(routeSimulatorProvider));
    }

    public static final class RejectQueryTokenHandshakeInterceptor implements HandshakeInterceptor {
        @Override
        public boolean beforeHandshake(
                ServerHttpRequest request,
                ServerHttpResponse response,
                WebSocketHandler wsHandler,
                Map<String, Object> attributes
        ) {
            String query = request.getURI().getRawQuery();
            if (StringUtils.hasText(query) && (query.startsWith("token=") || query.contains("&token="))) {
                response.setStatusCode(HttpStatus.UNAUTHORIZED);
                return false;
            }
            return true;
        }

        @Override
        public void afterHandshake(
                ServerHttpRequest request,
                ServerHttpResponse response,
                WebSocketHandler wsHandler,
                Exception exception
        ) {
        }
    }

    public static final class TrackingSubscriptionAuthInterceptor implements ChannelInterceptor {

        private final ObjectProvider<RouteSimulatorService> routeSimulatorProvider;

        public TrackingSubscriptionAuthInterceptor(ObjectProvider<RouteSimulatorService> routeSimulatorProvider) {
            this.routeSimulatorProvider = routeSimulatorProvider;
        }

        @Override
        public Message<?> preSend(Message<?> message, MessageChannel channel) {
            StompHeaderAccessor accessor = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);
            if (accessor == null || accessor.getCommand() != StompCommand.SUBSCRIBE) {
                return message;
            }

            String destination = accessor.getDestination();
            if (!StringUtils.hasText(destination)) {
                throw new AccessDeniedException("Subscription destination is required");
            }

            if (OPS_DASHBOARD_TOPIC.equals(destination)) {
                if (!hasOpsDashboardRole(accessor.getUser())) {
                    throw new AccessDeniedException("Unauthorized ops dashboard subscription");
                }
                return message;
            }

            if (destination.startsWith(TRACKING_TOPIC_PREFIX) && destination.endsWith(GPS_TOPIC_SUFFIX)) {
                String code = destination.substring(
                        TRACKING_TOPIC_PREFIX.length(),
                        destination.length() - GPS_TOPIC_SUFFIX.length()
                );
                CustomUserDetails user = extractUser(accessor.getUser());
                RouteSimulatorService simulator = routeSimulatorProvider.getIfAvailable();
                if (user == null || simulator == null || !simulator.canUserViewShipmentGps(code, user)) {
                    throw new AccessDeniedException("Unauthorized live GPS subscription");
                }
                return message;
            }

            if (destination.startsWith(TRACKING_TOPIC_PREFIX) && !destination.substring(TRACKING_TOPIC_PREFIX.length()).contains("/")) {
                return message;
            }

            if (extractUser(accessor.getUser()) == null) {
                throw new AccessDeniedException("Authentication required for subscription");
            }
            return message;
        }

        private CustomUserDetails extractUser(Principal principal) {
            if (principal instanceof Authentication auth && auth.getPrincipal() instanceof CustomUserDetails details) {
                return details;
            }
            return null;
        }

        private boolean hasOpsDashboardRole(Principal principal) {
            if (!(principal instanceof Authentication auth) || !(auth.getPrincipal() instanceof CustomUserDetails)) {
                return false;
            }
            return auth.getAuthorities().stream()
                    .anyMatch(a -> OPS_DASHBOARD_ROLES.contains(a.getAuthority()));
        }
    }
}
