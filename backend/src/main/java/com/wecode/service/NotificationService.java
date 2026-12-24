package com.wecode.service;

import com.wecode.domain.entity.Invitation;
import com.wecode.domain.entity.Notification;
import com.wecode.domain.entity.User;
import com.wecode.domain.enums.InvitationStatus;
import com.wecode.domain.enums.NotificationCategory;
import com.wecode.dto.WeCodeDtos.InvitationDto;
import com.wecode.dto.WeCodeDtos.NotificationDto;
import com.wecode.dto.WeCodeDtos.RoomSummaryDto;
import com.wecode.exception.ApiException;
import com.wecode.repository.InvitationRepository;
import com.wecode.repository.NotificationRepository;
import com.wecode.websocket.WsSessionRegistry;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class NotificationService {

    private final NotificationRepository notificationRepository;
    private final InvitationRepository invitationRepository;
    private final RoomService roomService;
    private final AuthService authService;
    private final EventBusService eventBusService;
    private final WsSessionRegistry wsRegistry;

    public NotificationService(
            NotificationRepository notificationRepository,
            InvitationRepository invitationRepository,
            RoomService roomService,
            AuthService authService,
            EventBusService eventBusService,
            WsSessionRegistry wsRegistry) {
        this.notificationRepository = notificationRepository;
        this.invitationRepository = invitationRepository;
        this.roomService = roomService;
        this.authService = authService;
        this.eventBusService = eventBusService;
        this.wsRegistry = wsRegistry;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listNotifications(UUID userId) {
        List<NotificationDto> items = notificationRepository
                .findByUserIdOrderByCreatedAtDesc(userId, PageRequest.of(0, 100))
                .stream()
                .map(this::toDto)
                .toList();
        long unread = notificationRepository.countByUserIdAndReadFalse(userId);
        return Map.of("notifications", items, "unreadCount", unread);
    }

    @Transactional
    public NotificationDto markRead(UUID userId, UUID notificationId) {
        Notification notif = notificationRepository.findByIdAndUserId(notificationId, userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Notification not found."));
        notif.setRead(true);
        return toDto(notif);
    }

    @Transactional
    public void markAllRead(UUID userId) {
        notificationRepository.markAllReadByUserId(userId);
    }

    @Transactional
    public void deleteNotification(UUID userId, UUID notificationId) {
        Notification notif = notificationRepository.findByIdAndUserId(notificationId, userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Notification not found."));
        notificationRepository.delete(notif);
    }

    @Transactional(readOnly = true)
    public Map<String, List<InvitationDto>> listInvitations(UUID userId) {
        User user = authService.requireUser(userId);
        List<InvitationDto> incoming = invitationRepository.findIncomingForUser(userId, user.getEmail())
                .stream()
                .map(roomService::toInvitationDto)
                .toList();
        List<InvitationDto> sent = invitationRepository.findSentByUser(userId)
                .stream()
                .map(roomService::toInvitationDto)
                .toList();
        return Map.of("incoming", incoming, "sent", sent);
    }

    @Transactional
    public Map<String, Object> respondToInvitation(UUID userId, UUID invitationId, String action) {
        User user = authService.requireUser(userId);
        Invitation inv = invitationRepository.findById(invitationId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Invitation not found."));

        boolean matchesUser = (inv.getInviteeUser() != null && inv.getInviteeUser().getId().equals(userId))
                || inv.getInviteeEmail().equalsIgnoreCase(user.getEmail());
        if (!matchesUser) {
            throw new ApiException(HttpStatus.FORBIDDEN, "You cannot respond to an invitation addressed to another user.");
        }
        if (inv.getStatus() != InvitationStatus.PENDING) {
            throw new ApiException(HttpStatus.CONFLICT, "This invitation has already been " + inv.getStatus().toJson() + ".");
        }

        boolean accept = "accept".equalsIgnoreCase(action);
        inv.setStatus(accept ? InvitationStatus.ACCEPTED : InvitationStatus.DECLINED);
        inv.setInviteeUser(user);
        inv.setRespondedAt(Instant.now());
        roomService.syncInvitationNotifications(inv.getId());

        RoomSummaryDto roomSummary = null;
        if (accept) {
            roomService.addRoomAndProjectMember(inv.getRoom(), user, inv.getRole());
            wsRegistry.broadcastRoomMembersChanged(inv.getRoom().getId());
            roomSummary = roomService.toSummary(inv.getRoom(), inv.getRole());
        }

        Notification reply = new Notification();
        reply.setUser(inv.getInviter());
        reply.setActor(user);
        reply.setTopic("room.invitations");
        reply.setCategory(NotificationCategory.INVITATION);
        reply.setTitle("Invitation " + (accept ? "accepted" : "declined"));
        reply.setBody(user.getDisplayName() + (accept ? " accepted" : " declined") + " your invitation to " + inv.getRoom().getName() + ".");
        reply.setProject(inv.getRoom().getProject());
        reply.setRoom(inv.getRoom());
        reply.setInvitation(inv);
        notificationRepository.save(reply);

        wsRegistry.sendToUser(
                inv.getInviter().getId(),
                Map.of("type", "notification:new", "notification", toDto(reply))
        );

        eventBusService.publish(
                "room.invitations",
                accept ? "invitation.accepted" : "invitation.declined",
                user.getId(),
                user.getDisplayName(),
                user.getDisplayName() + (accept ? " accepted" : " declined") + " invitation to " + inv.getRoom().getName(),
                inv.getRoom().getProject().getId(),
                inv.getRoom().getId(),
                Map.of("invitationId", inv.getId().toString())
        );

        Map<String, Object> out = new HashMap<>();
        out.put("invitation", roomService.toInvitationDto(inv));
        out.put("room", roomSummary);
        return out;
    }

    public NotificationDto toDto(Notification n) {
        return roomService.toNotificationDto(n);
    }
}
