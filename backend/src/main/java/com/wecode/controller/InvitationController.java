package com.wecode.controller;

import com.wecode.dto.WeCodeDtos.InvitationDto;
import com.wecode.dto.WeCodeDtos.RespondInvitationRequest;
import com.wecode.exception.ApiException;
import com.wecode.security.AuthenticatedUser;
import com.wecode.service.NotificationService;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/invitations")
public class InvitationController {

    private final NotificationService notificationService;

    public InvitationController(NotificationService notificationService) {
        this.notificationService = notificationService;
    }

    @GetMapping
    public Map<String, List<InvitationDto>> listInvitations(@AuthenticationPrincipal AuthenticatedUser auth) {
        return notificationService.listInvitations(auth.id());
    }

    @PostMapping("/{invitationId}/respond")
    public Map<String, Object> respondToInvitation(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID invitationId,
            @Valid @RequestBody RespondInvitationRequest req) {
        String action = req.action().trim();
        if (!"accept".equalsIgnoreCase(action) && !"decline".equalsIgnoreCase(action)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Action must be 'accept' or 'decline'.");
        }
        return notificationService.respondToInvitation(auth.id(), invitationId, action);
    }
}
