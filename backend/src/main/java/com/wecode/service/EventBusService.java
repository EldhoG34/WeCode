package com.wecode.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.wecode.domain.entity.BrokerEvent;
import com.wecode.domain.entity.CollaborationRoom;
import com.wecode.domain.entity.Project;
import com.wecode.dto.WeCodeDtos.BrokerEventDto;
import com.wecode.repository.BrokerEventRepository;
import com.wecode.repository.CollaborationRoomRepository;
import com.wecode.repository.ProjectRepository;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class EventBusService {

    public static final List<String> TOPICS = List.of(
            "room.invitations",
            "project.updates",
            "collaboration.activity",
            "chat.mentions",
            "execution.completed",
            "system.events"
    );

    private static final UUID NIL_UUID = new UUID(0L, 0L);

    private final BrokerEventRepository eventRepository;
    private final ProjectRepository projectRepository;
    private final CollaborationRoomRepository roomRepository;
    private final ObjectMapper objectMapper;

    public EventBusService(
            BrokerEventRepository eventRepository,
            ProjectRepository projectRepository,
            CollaborationRoomRepository roomRepository,
            ObjectMapper objectMapper) {
        this.eventRepository = eventRepository;
        this.projectRepository = projectRepository;
        this.roomRepository = roomRepository;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public BrokerEventDto publish(
            String topic,
            String eventType,
            UUID actorId,
            String actorName,
            String summary,
            UUID projectId,
            UUID roomId,
            Map<String, Object> payload) {
        String safeTopic = TOPICS.contains(topic) ? topic : "system.events";
        long nextOffset = eventRepository.findMaxOffsetByTopic(safeTopic) + 1;

        BrokerEvent event = new BrokerEvent();
        event.setTopic(safeTopic);
        event.setPartitionNum(0);
        event.setTopicOffset(nextOffset);
        event.setEventKey(roomId != null ? roomId.toString() : (projectId != null ? projectId.toString() : safeTopic));
        event.setEventType(eventType);
        event.setActorId(actorId);
        event.setActorName(actorName == null || actorName.isBlank() ? "System" : actorName);
        event.setSummary(summary.length() > 500 ? summary.substring(0, 497) + "..." : summary);
        event.setProjectId(projectId);
        event.setRoomId(roomId);
        try {
            event.setPayloadJson(objectMapper.writeValueAsString(payload == null ? Map.of() : payload));
        } catch (Exception ex) {
            event.setPayloadJson("{}");
        }
        eventRepository.save(event);
        return toDto(event);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listVisibleEvents(UUID userId) {
        List<UUID> projectIds = projectRepository.findAccessibleByUserId(userId).stream()
                .map(Project::getId)
                .toList();
        List<UUID> roomIds = roomRepository.findAccessibleByUserId(userId).stream()
                .map(CollaborationRoom::getId)
                .toList();

        List<UUID> safeProjects = projectIds.isEmpty() ? List.of(NIL_UUID) : projectIds;
        List<UUID> safeRooms = roomIds.isEmpty() ? List.of(NIL_UUID) : roomIds;

        List<BrokerEventDto> events = eventRepository
                .findVisibleEvents(userId, safeProjects, safeRooms, PageRequest.of(0, 100))
                .stream()
                .map(this::toDto)
                .toList();

        Map<String, Long> offsets = new LinkedHashMap<>();
        for (String topic : TOPICS) {
            offsets.put(topic, eventRepository.findMaxOffsetByTopic(topic));
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("events", events);
        out.put("topicOffsets", offsets);
        return out;
    }

    private BrokerEventDto toDto(BrokerEvent e) {
        Map<String, Object> payload;
        try {
            payload = objectMapper.readValue(
                    e.getPayloadJson() == null ? "{}" : e.getPayloadJson(),
                    new TypeReference<>() {});
        } catch (Exception ex) {
            payload = Map.of();
        }
        return new BrokerEventDto(
                e.getId(),
                e.getTopic(),
                e.getPartitionNum(),
                e.getTopicOffset(),
                e.getEventKey(),
                e.getEventType(),
                e.getActorId(),
                e.getActorName(),
                e.getSummary(),
                e.getRoomId(),
                e.getProjectId(),
                payload,
                e.getCreatedAt()
        );
    }
}
