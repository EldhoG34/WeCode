package com.wecode.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.wecode.domain.entity.CollaborationRoom;
import com.wecode.domain.entity.Notification;
import com.wecode.domain.entity.RoomMember;
import com.wecode.domain.entity.RoomMessage;
import com.wecode.domain.entity.User;
import com.wecode.domain.enums.NotificationCategory;
import com.wecode.dto.WeCodeDtos.ChatMessageDto;
import com.wecode.dto.WeCodeDtos.CodeSnippetDto;
import com.wecode.dto.WeCodeDtos.SendChatMessageRequest;
import com.wecode.repository.NotificationRepository;
import com.wecode.repository.RoomMemberRepository;
import com.wecode.repository.RoomMessageRepository;
import com.wecode.websocket.WsSessionRegistry;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ChatService {

    private static final Pattern MENTION_PATTERN = Pattern.compile("@([a-zA-Z0-9_.-]{2,32})");

    private final RoomMessageRepository messageRepository;
    private final RoomMemberRepository roomMemberRepository;
    private final NotificationRepository notificationRepository;
    private final RoomService roomService;
    private final AuthService authService;
    private final NotificationService notificationService;
    private final EventBusService eventBusService;
    private final WsSessionRegistry wsRegistry;
    private final ObjectMapper objectMapper;

    public ChatService(
            RoomMessageRepository messageRepository,
            RoomMemberRepository roomMemberRepository,
            NotificationRepository notificationRepository,
            RoomService roomService,
            AuthService authService,
            NotificationService notificationService,
            EventBusService eventBusService,
            WsSessionRegistry wsRegistry,
            ObjectMapper objectMapper) {
        this.messageRepository = messageRepository;
        this.roomMemberRepository = roomMemberRepository;
        this.notificationRepository = notificationRepository;
        this.roomService = roomService;
        this.authService = authService;
        this.notificationService = notificationService;
        this.eventBusService = eventBusService;
        this.wsRegistry = wsRegistry;
        this.objectMapper = objectMapper;
    }

    @Transactional(readOnly = true)
    public List<ChatMessageDto> listMessages(UUID userId, UUID roomId) {
        CollaborationRoom room = roomService.requireRoom(roomId);
        roomService.requireAccess(room, userId);
        return messageRepository.findByRoomIdWithUser(roomId, PageRequest.of(0, 200))
                .stream()
                .map(this::toDto)
                .toList();
    }

    @Transactional
    public ChatMessageDto sendMessage(UUID userId, UUID roomId, SendChatMessageRequest req) {
        CollaborationRoom room = roomService.requireRoom(roomId);
        roomService.requireAccess(room, userId);
        User sender = authService.requireUser(userId);

        List<String> mentions = extractMentions(req.text());

        RoomMessage msg = new RoomMessage();
        msg.setRoom(room);
        msg.setUser(sender);
        msg.setBody(req.text().trim());
        try {
            msg.setMentionsJson(objectMapper.writeValueAsString(mentions));
            if (req.codeSnippet() != null) {
                msg.setCodeSnippetJson(objectMapper.writeValueAsString(req.codeSnippet()));
            }
        } catch (Exception ignored) {
            msg.setMentionsJson("[]");
        }
        messageRepository.save(msg);

        ChatMessageDto dto = toDto(msg);

        // Broadcast to active room peers
        wsRegistry.broadcastToRoom(
                roomId,
                Map.of("type", "chat:message", "roomId", roomId.toString(), "message", dto),
                null
        );

        // Create mention notifications for matching room members
        if (!mentions.isEmpty()) {
            Set<String> mentionLower = new LinkedHashSet<>();
            for (String m : mentions) mentionLower.add(m.toLowerCase(Locale.ROOT));

            List<RoomMember> members = roomMemberRepository.findByRoomIdWithUser(roomId);
            for (RoomMember member : members) {
                User target = member.getUser();
                if (target.getId().equals(userId)) continue;
                if (!mentionLower.contains(target.getUsername().toLowerCase(Locale.ROOT))) continue;

                Notification notif = new Notification();
                notif.setUser(target);
                notif.setActor(sender);
                notif.setTopic("chat.mentions");
                notif.setCategory(NotificationCategory.MENTION);
                notif.setTitle(sender.getDisplayName() + " mentioned you");
                notif.setBody(truncate(req.text().trim(), 180));
                notif.setProject(room.getProject());
                notif.setRoom(room);
                notificationRepository.save(notif);

                wsRegistry.sendToUser(
                        target.getId(),
                        Map.of("type", "notification:new", "notification", notificationService.toDto(notif))
                );

                eventBusService.publish(
                        "chat.mentions",
                        "chat.mention",
                        sender.getId(),
                        sender.getDisplayName(),
                        sender.getDisplayName() + " mentioned @" + target.getUsername() + " in " + room.getName(),
                        room.getProject().getId(),
                        roomId,
                        Map.of("messageId", msg.getId().toString(), "targetUserId", target.getId().toString())
                );
            }
        }

        return dto;
    }

    private ChatMessageDto toDto(RoomMessage m) {
        CodeSnippetDto snippet = null;
        if (m.getCodeSnippetJson() != null && !m.getCodeSnippetJson().isBlank()) {
            try {
                snippet = objectMapper.readValue(m.getCodeSnippetJson(), CodeSnippetDto.class);
            } catch (Exception ignored) {
            }
        }
        List<String> mentions = List.of();
        if (m.getMentionsJson() != null && !m.getMentionsJson().isBlank()) {
            try {
                mentions = objectMapper.readValue(m.getMentionsJson(), new TypeReference<>() {});
            } catch (Exception ignored) {
            }
        }
        User u = m.getUser();
        return new ChatMessageDto(
                m.getId(),
                m.getRoom().getId(),
                u.getId(),
                u.getUsername(),
                u.getDisplayName(),
                u.getAvatarColor(),
                m.getBody(),
                snippet,
                mentions,
                m.getCreatedAt()
        );
    }

    private static List<String> extractMentions(String text) {
        Set<String> found = new LinkedHashSet<>();
        Matcher matcher = MENTION_PATTERN.matcher(text);
        while (matcher.find()) {
            found.add(matcher.group(1));
        }
        return new ArrayList<>(found);
    }

    private static String truncate(String s, int max) {
        return s.length() > max ? s.substring(0, max - 3) + "..." : s;
    }
}
