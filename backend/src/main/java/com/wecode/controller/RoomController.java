package com.wecode.controller;

import com.wecode.dto.WeCodeDtos.ChatMessageDto;
import com.wecode.dto.WeCodeDtos.CreateRoomRequest;
import com.wecode.dto.WeCodeDtos.InvitationDto;
import com.wecode.dto.WeCodeDtos.InviteMemberRequest;
import com.wecode.dto.WeCodeDtos.JoinRoomRequest;
import com.wecode.dto.WeCodeDtos.RoomDetailDto;
import com.wecode.dto.WeCodeDtos.RoomSummaryDto;
import com.wecode.dto.WeCodeDtos.SaveRoomRequest;
import com.wecode.dto.WeCodeDtos.SaveYjsStateRequest;
import com.wecode.dto.WeCodeDtos.SendChatMessageRequest;
import com.wecode.dto.WeCodeDtos.UpdateMemberRoleRequest;
import com.wecode.dto.WeCodeDtos.UpdateRoomRequest;
import com.wecode.security.AuthenticatedUser;
import com.wecode.service.ChatService;
import com.wecode.service.RoomService;
import jakarta.validation.Valid;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/rooms")
public class RoomController {

    private final RoomService roomService;
    private final ChatService chatService;

    public RoomController(RoomService roomService, ChatService chatService) {
        this.roomService = roomService;
        this.chatService = chatService;
    }

    @GetMapping
    public Map<String, List<RoomSummaryDto>> listRooms(@AuthenticationPrincipal AuthenticatedUser auth) {
        return Map.of("rooms", roomService.listRooms(auth.id()));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, RoomDetailDto> createRoom(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @Valid @RequestBody CreateRoomRequest req) {
        return Map.of("room", roomService.createRoom(auth.id(), req));
    }

    @GetMapping("/{roomId}")
    public Map<String, RoomDetailDto> getRoom(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID roomId) {
        return Map.of("room", roomService.getRoom(auth.id(), roomId));
    }

    @PostMapping("/join-by-code")
    public Map<String, RoomDetailDto> joinByCode(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @Valid @RequestBody JoinRoomRequest req) {
        return Map.of("room", roomService.joinByCode(auth.id(), req.code()));
    }

    @PatchMapping("/{roomId}")
    public Map<String, RoomDetailDto> updateRoom(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID roomId,
            @Valid @RequestBody UpdateRoomRequest req) {
        return Map.of("room", roomService.updateRoom(auth.id(), roomId, req));
    }

    @DeleteMapping("/{roomId}")
    public Map<String, Boolean> deleteRoom(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID roomId) {
        roomService.deleteRoom(auth.id(), roomId);
        return Map.of("ok", true);
    }

    @PostMapping("/{roomId}/save")
    public Map<String, Object> saveRoom(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID roomId,
            @RequestBody(required = false) SaveRoomRequest req) {
        Instant savedAt = roomService.saveRoomSnapshot(auth.id(), roomId, req);
        return Map.of("ok", true, "savedAt", savedAt.toString());
    }

    @PostMapping("/{roomId}/yjs-state")
    public Map<String, Boolean> saveYjsState(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID roomId,
            @Valid @RequestBody SaveYjsStateRequest req) {
        roomService.saveYjsState(auth.id(), roomId, req.yjsStateBase64());
        return Map.of("ok", true);
    }

    @GetMapping("/{roomId}/messages")
    public Map<String, List<ChatMessageDto>> listMessages(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID roomId) {
        return Map.of("messages", chatService.listMessages(auth.id(), roomId));
    }

    @PostMapping("/{roomId}/messages")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, ChatMessageDto> sendMessage(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID roomId,
            @Valid @RequestBody SendChatMessageRequest req) {
        return Map.of("message", chatService.sendMessage(auth.id(), roomId, req));
    }

    @PostMapping("/{roomId}/invite")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, InvitationDto> inviteMember(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID roomId,
            @Valid @RequestBody InviteMemberRequest req) {
        return Map.of("invitation", roomService.inviteMember(auth.id(), roomId, req));
    }

    @PatchMapping("/{roomId}/members/{targetUserId}")
    public Map<String, RoomDetailDto> updateMemberRole(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID roomId,
            @PathVariable UUID targetUserId,
            @Valid @RequestBody UpdateMemberRoleRequest req) {
        return Map.of("room", roomService.updateMemberRole(auth.id(), roomId, targetUserId, req.role()));
    }

    @DeleteMapping("/{roomId}/members/{targetUserId}")
    public Map<String, Boolean> removeMember(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID roomId,
            @PathVariable UUID targetUserId) {
        roomService.removeMember(auth.id(), roomId, targetUserId);
        return Map.of("ok", true);
    }
}
