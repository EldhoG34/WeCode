package com.wecode.service;

import com.wecode.domain.entity.AiConversation;
import com.wecode.domain.entity.AiMessage;
import com.wecode.domain.entity.CollaborationRoom;
import com.wecode.domain.entity.Project;
import com.wecode.domain.entity.ProjectFile;
import com.wecode.domain.entity.User;
import com.wecode.domain.enums.AiTaskMode;
import com.wecode.dto.WeCodeDtos.AiConversationDto;
import com.wecode.dto.WeCodeDtos.AiMessageDto;
import com.wecode.dto.WeCodeDtos.CreateAiConversationRequest;
import com.wecode.dto.WeCodeDtos.CreateAiMessageRequest;
import com.wecode.exception.ApiException;
import com.wecode.repository.AiConversationRepository;
import com.wecode.repository.AiMessageRepository;
import com.wecode.repository.ProjectFileRepository;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AiConversationService {

    private final AiConversationRepository conversationRepository;
    private final AiMessageRepository messageRepository;
    private final ProjectFileRepository projectFileRepository;
    private final ProjectService projectService;
    private final RoomService roomService;
    private final AuthService authService;

    public AiConversationService(
            AiConversationRepository conversationRepository,
            AiMessageRepository messageRepository,
            ProjectFileRepository projectFileRepository,
            ProjectService projectService,
            RoomService roomService,
            AuthService authService) {
        this.conversationRepository = conversationRepository;
        this.messageRepository = messageRepository;
        this.projectFileRepository = projectFileRepository;
        this.projectService = projectService;
        this.roomService = roomService;
        this.authService = authService;
    }

    @Transactional(readOnly = true)
    public List<AiConversationDto> listConversations(UUID userId, UUID roomId) {
        List<AiConversation> rows = roomId == null
                ? conversationRepository.findByUserIdOrderByUpdatedAtDesc(userId)
                : conversationRepository.findByUserIdAndRoomIdOrderByUpdatedAtDesc(userId, roomId);
        return rows.stream().map(this::toConversationDto).toList();
    }

    @Transactional
    public AiConversationDto createConversation(UUID userId, CreateAiConversationRequest req) {
        User user = authService.requireUser(userId);
        Project project = null;
        if (req.projectId() != null) {
            project = projectService.requireProject(req.projectId());
            projectService.requireAccess(project, userId);
        }
        CollaborationRoom room = null;
        if (req.roomId() != null) {
            room = roomService.requireRoom(req.roomId());
            roomService.requireAccess(room, userId);
        }

        AiConversation convo = new AiConversation();
        convo.setUser(user);
        convo.setProject(project);
        convo.setRoom(room);
        convo.setTitle(req.title().trim());
        convo.setModel(req.model().trim());
        conversationRepository.save(convo);
        return toConversationDto(convo);
    }

    @Transactional(readOnly = true)
    public List<AiMessageDto> listMessages(UUID userId, UUID conversationId) {
        requireOwnedConversation(userId, conversationId);
        return messageRepository.findByConversationIdOrderByCreatedAtAsc(conversationId)
                .stream()
                .map(this::toMessageDto)
                .toList();
    }

    @Transactional
    public AiMessageDto appendMessage(UUID userId, UUID conversationId, CreateAiMessageRequest req) {
        AiConversation convo = requireOwnedConversation(userId, conversationId);
        ProjectFile file = null;
        if (req.projectFileId() != null) {
            file = projectFileRepository.findById(req.projectFileId())
                    .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Referenced file not found."));
            projectService.requireAccess(file.getProject(), userId);
        }

        AiMessage msg = new AiMessage();
        msg.setConversation(convo);
        msg.setProjectFile(file);
        msg.setRole(req.role());
        msg.setTaskMode(req.taskMode() == null ? AiTaskMode.CHAT : req.taskMode());
        msg.setContent(req.content());
        msg.setError(Boolean.TRUE.equals(req.isError()));
        msg.setTokenUsageJson(req.tokenUsageJson());
        messageRepository.save(msg);

        convo.setUpdatedAt(Instant.now());
        return toMessageDto(msg);
    }

    @Transactional
    public void deleteConversation(UUID userId, UUID conversationId) {
        AiConversation convo = requireOwnedConversation(userId, conversationId);
        conversationRepository.delete(convo);
    }

    private AiConversation requireOwnedConversation(UUID userId, UUID conversationId) {
        return conversationRepository.findByIdAndUserId(conversationId, userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "AI conversation not found."));
    }

    private AiConversationDto toConversationDto(AiConversation c) {
        return new AiConversationDto(
                c.getId(),
                c.getUser().getId(),
                c.getProject() == null ? null : c.getProject().getId(),
                c.getRoom() == null ? null : c.getRoom().getId(),
                c.getTitle(),
                c.getModel(),
                c.getCreatedAt(),
                c.getUpdatedAt()
        );
    }

    private AiMessageDto toMessageDto(AiMessage m) {
        return new AiMessageDto(
                m.getId(),
                m.getConversation().getId(),
                m.getProjectFile() == null ? null : m.getProjectFile().getId(),
                m.getRole(),
                m.getTaskMode(),
                m.getContent(),
                m.isError(),
                m.getTokenUsageJson(),
                m.getCreatedAt()
        );
    }
}
