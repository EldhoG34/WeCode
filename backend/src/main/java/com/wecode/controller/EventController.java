package com.wecode.controller;

import com.wecode.security.AuthenticatedUser;
import com.wecode.service.EventBusService;
import java.util.Map;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/events")
public class EventController {

    private final EventBusService eventBusService;

    public EventController(EventBusService eventBusService) {
        this.eventBusService = eventBusService;
    }

    @GetMapping
    public Map<String, Object> listEvents(@AuthenticationPrincipal AuthenticatedUser auth) {
        return eventBusService.listVisibleEvents(auth.id());
    }
}
