package com.wecode.websocket;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.wecode.domain.enums.MemberRole;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

@Component
public class WsSessionRegistry {

    private static final Logger log = LoggerFactory.getLogger(WsSessionRegistry.class);
    private static final int MAX_BUFFERED_UPDATES_PER_ROOM = 2000;

    private final ObjectMapper objectMapper;
    private final Map<String, ClientState> sessions = new ConcurrentHashMap<>();
    private final Map<UUID, Set<String>> userSessions = new ConcurrentHashMap<>();
    private final Map<UUID, Set<String>> roomSessions = new ConcurrentHashMap<>();
    private final Map<UUID, Deque<String>> roomYjsUpdates = new ConcurrentHashMap<>();

    public WsSessionRegistry(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public ClientState register(WebSocketSession session) {
        ClientState state = new ClientState(session);
        sessions.put(session.getId(), state);
        return state;
    }

    public ClientState get(WebSocketSession session) {
        return sessions.get(session.getId());
    }

    public void bindUser(ClientState state, UUID userId, String username, String displayName, String avatarColor) {
        if (state.userId != null) {
            Set<String> prev = userSessions.get(state.userId);
            if (prev != null) {
                prev.remove(state.session.getId());
                if (prev.isEmpty()) userSessions.remove(state.userId);
            }
        }
        state.userId = userId;
        state.username = username;
        state.displayName = displayName;
        state.avatarColor = avatarColor;
        userSessions.computeIfAbsent(userId, k -> ConcurrentHashMap.newKeySet()).add(state.session.getId());
    }

    public void joinRoom(ClientState state, UUID roomId, MemberRole role) {
        if (state.roomId != null && !state.roomId.equals(roomId)) {
            leaveRoom(state);
        }
        state.roomId = roomId;
        state.role = role;
        state.lastActiveAt = System.currentTimeMillis();
        roomSessions.computeIfAbsent(roomId, k -> ConcurrentHashMap.newKeySet()).add(state.session.getId());
    }

    public UUID leaveRoom(ClientState state) {
        UUID prevRoomId = state.roomId;
        if (prevRoomId == null) return null;
        Set<String> members = roomSessions.get(prevRoomId);
        if (members != null) {
            members.remove(state.session.getId());
            if (members.isEmpty()) {
                roomSessions.remove(prevRoomId);
            }
        }
        state.roomId = null;
        state.role = null;
        state.activeFileId = null;
        state.activeFileName = null;
        state.cursor = null;
        return prevRoomId;
    }

    public void remove(WebSocketSession session) {
        ClientState state = sessions.remove(session.getId());
        if (state == null) return;
        UUID prevRoom = leaveRoom(state);
        if (prevRoom != null) {
            broadcastRoomPresence(prevRoom);
        }
        if (state.userId != null) {
            Set<String> bucket = userSessions.get(state.userId);
            if (bucket != null) {
                bucket.remove(session.getId());
                if (bucket.isEmpty()) userSessions.remove(state.userId);
            }
        }
    }

    public void bufferYjsUpdate(UUID roomId, String updateBase64) {
        Deque<String> queue = roomYjsUpdates.computeIfAbsent(roomId, k -> new ArrayDeque<>());
        synchronized (queue) {
            if (queue.size() >= MAX_BUFFERED_UPDATES_PER_ROOM) {
                queue.pollFirst();
            }
            queue.addLast(updateBase64);
        }
    }

    public List<String> getBufferedYjsUpdates(UUID roomId) {
        Deque<String> queue = roomYjsUpdates.get(roomId);
        if (queue == null) return List.of();
        synchronized (queue) {
            return new ArrayList<>(queue);
        }
    }

    public void clearBufferedYjsUpdates(UUID roomId) {
        Deque<String> queue = roomYjsUpdates.get(roomId);
        if (queue != null) {
            synchronized (queue) {
                queue.clear();
            }
        }
    }

    public int getActiveCount(UUID roomId) {
        Set<String> ids = roomSessions.get(roomId);
        if (ids == null) return 0;
        Set<UUID> uniqueUsers = ConcurrentHashMap.newKeySet();
        for (String id : ids) {
            ClientState st = sessions.get(id);
            if (st != null && st.userId != null) uniqueUsers.add(st.userId);
        }
        return uniqueUsers.size();
    }

    public List<Map<String, Object>> getRoomPresenceList(UUID roomId) {
        Set<String> ids = roomSessions.get(roomId);
        if (ids == null || ids.isEmpty()) return List.of();
        Map<UUID, ClientState> byUser = new LinkedHashMap<>();
        for (String id : ids) {
            ClientState st = sessions.get(id);
            if (st == null || st.userId == null || st.role == null) continue;
            ClientState prev = byUser.get(st.userId);
            if (prev == null || st.lastActiveAt >= prev.lastActiveAt) {
                byUser.put(st.userId, st);
            }
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (ClientState st : byUser.values()) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("userId", st.userId.toString());
            item.put("username", st.username);
            item.put("displayName", st.displayName);
            item.put("avatarColor", st.avatarColor);
            item.put("role", st.role.toJson());
            item.put("activeFileId", st.activeFileId);
            item.put("activeFileName", st.activeFileName);
            item.put("cursor", st.cursor);
            item.put("lastActiveAt", st.lastActiveAt);
            result.add(item);
        }
        return result;
    }

    public void sendJson(WebSocketSession session, Map<String, Object> payload) {
        if (!session.isOpen()) return;
        try {
            String json = objectMapper.writeValueAsString(payload);
            synchronized (session) {
                if (session.isOpen()) {
                    session.sendMessage(new TextMessage(json));
                }
            }
        } catch (IOException ex) {
            log.debug("Failed to send WS message: {}", ex.getMessage());
        }
    }

    public void sendToUser(UUID userId, Map<String, Object> payload) {
        Set<String> ids = userSessions.get(userId);
        if (ids == null) return;
        for (String id : ids) {
            ClientState st = sessions.get(id);
            if (st != null) sendJson(st.session, payload);
        }
    }

    public void broadcastToRoom(UUID roomId, Map<String, Object> payload, String excludeSessionId) {
        Set<String> ids = roomSessions.get(roomId);
        if (ids == null) return;
        for (String id : ids) {
            if (excludeSessionId != null && excludeSessionId.equals(id)) continue;
            ClientState st = sessions.get(id);
            if (st != null) sendJson(st.session, payload);
        }
    }

    public void broadcastRoomPresence(UUID roomId) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", "presence:state");
        payload.put("roomId", roomId.toString());
        payload.put("participants", getRoomPresenceList(roomId));
        broadcastToRoom(roomId, payload, null);
    }

    public void broadcastRoomMembersChanged(UUID roomId) {
        broadcastToRoom(roomId, Map.of("type", "room:members", "roomId", roomId.toString()), null);
    }

    public void updateUserRoleInRoom(UUID roomId, UUID userId, MemberRole nextRole) {
        Set<String> ids = roomSessions.get(roomId);
        if (ids == null) return;
        for (String id : ids) {
            ClientState st = sessions.get(id);
            if (st != null && userId.equals(st.userId)) {
                st.role = nextRole;
            }
        }
    }

    public void removeUserFromRoom(UUID roomId, UUID userId) {
        Set<String> ids = roomSessions.get(roomId);
        if (ids == null) return;
        boolean changed = false;
        for (String id : new ArrayList<>(ids)) {
            ClientState st = sessions.get(id);
            if (st != null && userId.equals(st.userId)) {
                leaveRoom(st);
                sendJson(st.session, Map.of(
                        "type", "error",
                        "message", "You were removed from this room"
                ));
                changed = true;
            }
        }
        if (changed) {
            broadcastRoomPresence(roomId);
        }
    }

    public void broadcastNodeChange(List<UUID> roomIds, String action, Object nodePayload, String actorName) {
        for (UUID roomId : roomIds) {
            Map<String, Object> msg = new LinkedHashMap<>();
            msg.put("type", "fs:change");
            msg.put("roomId", roomId.toString());
            msg.put("action", action);
            msg.put("node", nodePayload);
            msg.put("actorName", actorName);
            broadcastToRoom(roomId, msg, null);
        }
    }

    public static final class ClientState {
        public final WebSocketSession session;
        public UUID userId;
        public String username;
        public String displayName;
        public String avatarColor;
        public UUID roomId;
        public MemberRole role;
        public String activeFileId;
        public String activeFileName;
        public Map<String, Object> cursor;
        public long lastActiveAt = System.currentTimeMillis();

        public ClientState(WebSocketSession session) {
            this.session = session;
        }
    }
}
