package com.ryan.logisticexpress.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.bind.annotation.ModelAttribute;

/**
 * Exposes public map provider metadata to Thymeleaf views via layout/base.html.
 */
@ControllerAdvice
public class MapConfigAdvice {

    private final String mapProvider;
    private final String googleMapsApiKey;
    private final String goongMaptilesKey;

    public MapConfigAdvice(
            @Value("${app.maps.provider:carto}") String mapProvider,
            @Value("${app.maps.google-api-key:}") String googleMapsApiKey,
            @Value("${app.maps.goong-maptiles-key:}") String goongMaptilesKey
    ) {
        this.mapProvider = mapProvider != null ? mapProvider.trim().toLowerCase() : "carto";
        this.googleMapsApiKey = googleMapsApiKey != null ? googleMapsApiKey.trim() : "";
        this.goongMaptilesKey = goongMaptilesKey != null ? goongMaptilesKey.trim() : "";
    }

    @ModelAttribute("mapProvider")
    public String mapProvider() {
        return mapProvider;
    }

    @ModelAttribute("googleMapsApiKey")
    public String googleMapsApiKey() {
        return googleMapsApiKey;
    }

    @ModelAttribute("goongMaptilesKey")
    public String goongMaptilesKey() {
        return goongMaptilesKey;
    }
}
