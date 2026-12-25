package com.wecode.websocket;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.wecode.domain.entity.CollaborationRoom;
import com.wecode.domain.entity.User;
import com.wecode.domain.enums.MemberRole;
import com.wecode.repository.CollaborationRoomRepository;
import com.wecode.repository.RoomMemberRepository;
import com.wecode.repository.UserRepository;
import com.wecode.security.JwtService;
import com.wecode.websocket.WsSessionRegistry.ClientState;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

@Component
public class WeCodeWebSocketHandler extends TextWebSocketHandler {

    private static final int MAX_YJS_UPDATE_CHARS = 2_000_000;

    private final ObjectMapper objectMapper;
    private final JwtService jwtService;
    private final UserRepository userRepository;
    private final CollaborationRoomRepository roomRepository;
    private final RoomMemberRepository roomMemberRepository;
    private final WsSessionRegistry registry;

    public WeCodeWebSocketHandler(
            ObjectMapper objectMapper,
            JwtService jwtService,
            UserRepository userRepository,
            CollaborationRoomRepository roomRepository,
            RoomMemberRepository roomMemberRepository,
            WsSessionRegistry registry) {
        this.objectMapper = objectMapper;
        this.jwtService = jwtService;
        this.userRepository = userRepository;
        this.roomRepository = roomRepository;
        this.roomMemberRepository = roomMemberRepository;
        this.registry = registry;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        registry.register(session);
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        registry.remove(session);
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        registry.remove(session);
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        ClientState state = registry.get(session);
        if (state == null) {
            state = registry.register(session);
        }

        Map<String, Object> msg;
        try {
            msg = objectMapper.readValue(message.getPayload(), new TypeReference<>() {});
        } catch (Exception ex) {
            registry.sendJson(session, Map.of("type", "error", "message", "Invalid JSON message"));
            return;
        }

        String type = asString(msg.get("type"));
        if (type == null) type = "";

        switch (type) {
            case "auth" -> handleAuth(state, msg);
            case "room:join" -> {
                if (requireAuth(state)) handleRoomJoin(state, msg);
            }
            case "room:leave" -> {
                if (requireAuth(state)) {
                    UUID prev = registry.leaveRoom(state);
                    if (prev != null) registry.broadcastRoomPresence(prev);
                }
            }
            case "yjs:update" -> {
                if (requireAuth(state)) handleYjsUpdate(state, msg);
            }
            case "cursor:update" -> {
                if (requireAuth(state)) handleCursorUpdate(state, msg);
            }
            case "ping" -> registry.sendJson(session, Map.of("type", "pong", "ts", System.currentTimeMillis()));
            default -> {
                // Ignore unknown frames safely
            }
        }
    }

    private void handleAuth(ClientState state, Map<String, Object> msg) {
        String token = asString(msg.get("token"));
        Optional<UUID> userIdOpt = token == null ? Optional.empty() : jwtService.extractUserId(token);
        if (userIdOpt.isEmpty()) {
            registry.sendJson(state.session, Map.of("type", "auth:error", "message", "Invalid or expired token"));
            return;
        }
        Optional<User> userOpt = userRepository.findById(userIdOpt.get());
        if (userOpt.isEmpty() || !userOpt.get().isActive()) {
            registry.sendJson(state.session, Map.of("type", "auth:error", "message", "Account unavailable"));
            return;
        }
        User u = userOpt.get();
        registry.bindUser(state, u.getId(), u.getUsername(), u.getDisplayName(), u.getAvatarColor());
        registry.sendJson(state.session, Map.of("type", "auth:ok", "userId", u.getId().toString()));
    }

    private void handleRoomJoin(ClientState state, Map<String, Object> msg) {
        UUID roomId = parseUuid(asString(msg.get("roomId")));
        if (roomId == null) {
            registry.sendJson(state.session, Map.of("type", "error", "message", "Invalid room ID"));
            return;
        }
        Optional<CollaborationRoom> roomOpt = roomRepository.findById(roomId);
        if (roomOpt.isEmpty()) {
            registry.sendJson(state.session, Map.of("type", "error", "message", "Room not found"));
            return;
        }
        CollaborationRoom room = roomOpt.get();
        MemberRole role = resolveLiveRole(room, state.userId);
        if (role == null) {
            registry.sendJson(state.session, Map.of("type", "error", "message", "You do not have access to this room"));
            return;
        }

        UUID prevRoom = state.roomId;
        registry.joinRoom(state, roomId, role);
        if (prevRoom != null && !prevRoom.equals(roomId)) {
            registry.broadcastRoomPresence(prevRoom);
        }

        boolean hasState = room.getYjsState() != null && room.getYjsState().length > 0;
        Map<String, Object> sync = new LinkedHashMap<>();
        sync.put("type", "yjs:sync");
        sync.put("roomId", roomId.toString());
        sync.put("state", hasState ? Base64.getEncoder().encodeToString(room.getYjsState()) : null);
        sync.put("role", role.toJson());
        registry.sendJson(state.session, sync);

        // Replay any buffered incremental Yjs updates since the last saved snapshot
        List<String> updates = registry.getBufferedYjsUpdates(roomId);
        for (String update : updates) {
            registry.sendJson(state.session, Map.of(
                    "type", "yjs:update",
                    "roomId", roomId.toString(),
                    "update", update
            ));
        }

        Map<String, Object> synced = new LinkedHashMap<>();
        synced.put("type", "yjs:synced");
        synced.put("roomId", roomId.toString());
        synced.put("hasState", hasState || !updates.isEmpty());
        registry.sendJson(state.session, synced);

        registry.broadcastRoomPresence(roomId);
    }

    private void handleYjsUpdate(ClientState state, Map<String, Object> msg) {
        if (state.roomId == null) return;

        MemberRole liveRole = state.role;
        if (liveRole == null || !liveRole.canEdit()) {
            registry.sendJson(state.session, Map.of(
                    "type", "error",
                    "message", "View-only access: edits are not allowed in this room"
            ));
            return;
        }

        String update = asString(msg.get("update"));
        if (update == null || update.isBlank() || update.length() > MAX_YJS_UPDATE_CHARS) {
            return;
        }

        state.lastActiveAt = System.currentTimeMillis();
        registry.bufferYjsUpdate(state.roomId, update);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", "yjs:update");
        out.put("roomId", state.roomId.toString());
        out.put("update", update);
        out.put("senderId", state.userId.toString());
        registry.broadcastToRoom(state.roomId, out, state.session.getId());
    }

    @SuppressWarnings("unchecked")
    private void handleCursorUpdate(ClientState state, Map<String, Object> msg) {
        if (state.roomId == null) return;
        state.activeFileId = asString(msg.get("activeFileId"));
        state.activeFileName = asString(msg.get("activeFileName"));
        state.lastActiveAt = System.currentTimeMillis();

        Object rawCursor = msg.get("cursor");
        if (rawCursor instanceof Map<?, ?> cursorMap) {
            Map<String, Object> sanitized = new LinkedHashMap<>();
            sanitized.put("lineNumber", toInt(cursorMap.get("lineNumber"), 1));
            sanitized.put("column", toInt(cursorMap.get("column"), 1));
            putOptionalInt(sanitized, "selectionStartLineNumber", cursorMap.get("selectionStartLineNumber"));
            putOptionalInt(sanitized, "selectionStartColumn", cursorMap.get("selectionStartColumn"));
            putOptionalInt(sanitized, "selectionEndLineNumber", cursorMap.get("selectionEndLineNumber"));
            putOptionalInt(sanitized, "selectionEndColumn", cursorMap.get("selectionEndColumn"));
            state.cursor = sanitized;
        } else {
            state.cursor = null;
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", "presence:state");
        out.put("roomId", state.roomId.toString());
        out.put("participants", registry.getRoomPresenceList(state.roomId));
        registry.broadcastToRoom(state.roomId, out, state.session.getId());
    }

    private boolean requireAuth(ClientState state) {
        if (state.userId == null) {
            registry.sendJson(state.session, Map.of("type", "error", "message", "Authenticate before sending room messages"));
            return false;
        }
        return true;
    }

    private MemberRole resolveLiveRole(CollaborationRoom room, UUID userId) {
        if (room.getOwner().getId().equals(userId)) {
            return MemberRole.OWNER;
        }
        return roomMemberRepository.findByRoomIdAndUserId(room.getId(), userId)
                .map(rm -> rm.getRole())
                .orElse(null);
    }

    private static String asString(Object value) {
        return value instanceof String s ? s : null;
    }

    private static UUID parseUuid(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            return UUID.fromString(raw.trim());
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }

    private static int toInt(Object val, int fallback) {
        if (val instanceof Number n) return n.intValue();
        return fallback;
    }

    private static void putOptionalInt(Map<String, Object> target, String key, Object val) {
        if (val instanceof Number n) {
            target.put(key, n.intValue());
        }
    }
}
