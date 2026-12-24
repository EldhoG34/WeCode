package com.wecode.controller;

import com.wecode.dto.WeCodeDtos.NotificationDto;
import com.wecode.security.AuthenticatedUser;
import com.wecode.service.NotificationService;
import java.util.Map;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/notifications")
public class NotificationController {

    private final NotificationService notificationService;

    public NotificationController(NotificationService notificationService) {
        this.notificationService = notificationService;
    }

    @GetMapping
    public Map<String, Object> listNotifications(@AuthenticationPrincipal AuthenticatedUser auth) {
        return notificationService.listNotifications(auth.id());
    }

    @PostMapping("/read-all")
    public Map<String, Boolean> markAllRead(@AuthenticationPrincipal AuthenticatedUser auth) {
        notificationService.markAllRead(auth.id());
        return Map.of("ok", true);
    }

    @PatchMapping("/{notificationId}/read")
    public Map<String, NotificationDto> markRead(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID notificationId) {
        return Map.of("notification", notificationService.markRead(auth.id(), notificationId));
    }

    @DeleteMapping("/{notificationId}")
    public Map<String, Boolean> deleteNotification(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID notificationId) {
        notificationService.deleteNotification(auth.id(), notificationId);
        return Map.of("ok", true);
    }
}
