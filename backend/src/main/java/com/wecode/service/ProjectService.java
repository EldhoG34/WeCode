package com.wecode.service;

import com.wecode.domain.entity.CollaborationRoom;
import com.wecode.domain.entity.Project;
import com.wecode.domain.entity.ProjectFile;
import com.wecode.domain.entity.ProjectMember;
import com.wecode.domain.entity.RoomMember;
import com.wecode.domain.entity.User;
import com.wecode.domain.enums.FileNodeType;
import com.wecode.domain.enums.MemberRole;
import com.wecode.domain.enums.ProjectVisibility;
import com.wecode.dto.WeCodeDtos.CreateFileNodeRequest;
import com.wecode.dto.WeCodeDtos.CreateProjectRequest;
import com.wecode.dto.WeCodeDtos.FileNodeDto;
import com.wecode.dto.WeCodeDtos.ProjectDetailDto;
import com.wecode.dto.WeCodeDtos.ProjectSummaryDto;
import com.wecode.dto.WeCodeDtos.RoomSummaryDto;
import com.wecode.dto.WeCodeDtos.UpdateFileNodeRequest;
import com.wecode.dto.WeCodeDtos.UpdateProjectRequest;
import com.wecode.exception.ApiException;
import com.wecode.repository.CollaborationRoomRepository;
import com.wecode.repository.ProjectFileRepository;
import com.wecode.repository.ProjectMemberRepository;
import com.wecode.repository.ProjectRepository;
import com.wecode.repository.RoomMemberRepository;
import com.wecode.websocket.WsSessionRegistry;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProjectService {

    private static final String CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private final SecureRandom random = new SecureRandom();

    private final ProjectRepository projectRepository;
    private final ProjectMemberRepository projectMemberRepository;
    private final ProjectFileRepository projectFileRepository;
    private final CollaborationRoomRepository roomRepository;
    private final RoomMemberRepository roomMemberRepository;
    private final AuthService authService;
    private final StarterTemplateService starterTemplateService;
    private final EventBusService eventBusService;
    private final WsSessionRegistry wsRegistry;

    public ProjectService(
            ProjectRepository projectRepository,
            ProjectMemberRepository projectMemberRepository,
            ProjectFileRepository projectFileRepository,
            CollaborationRoomRepository roomRepository,
            RoomMemberRepository roomMemberRepository,
            AuthService authService,
            StarterTemplateService starterTemplateService,
            EventBusService eventBusService,
            WsSessionRegistry wsRegistry) {
        this.projectRepository = projectRepository;
        this.projectMemberRepository = projectMemberRepository;
        this.projectFileRepository = projectFileRepository;
        this.roomRepository = roomRepository;
        this.roomMemberRepository = roomMemberRepository;
        this.authService = authService;
        this.starterTemplateService = starterTemplateService;
        this.eventBusService = eventBusService;
        this.wsRegistry = wsRegistry;
    }

    @Transactional(readOnly = true)
    public List<ProjectSummaryDto> listProjects(UUID userId) {
        return projectRepository.findAccessibleByUserId(userId).stream()
                .map(p -> toSummary(p, resolveRole(p, userId)))
                .toList();
    }

    @Transactional
    public Map<String, Object> createProjectWithOptionalRoom(UUID userId, CreateProjectRequest req) {
        User owner = authService.requireUser(userId);
        String projectName = req.name().trim();
        if (projectName.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Project name cannot be empty.");
        }
        if (projectRepository.existsByOwnerIdAndNameIgnoreCase(userId, projectName, null)) {
            throw new ApiException(
                    HttpStatus.CONFLICT,
                    "You already have a project named \"" + projectName + "\". Choose a different name.");
        }
        Project project = new Project();
        project.setOwner(owner);
        project.setName(projectName);
        project.setDescription(req.description() == null ? "" : req.description().trim());
        project.setPrimaryLanguage(req.primaryLanguage() == null || req.primaryLanguage().isBlank()
                ? "typescript"
                : req.primaryLanguage().trim().toLowerCase(Locale.ROOT));
        project.setVisibility(req.visibility() == null ? ProjectVisibility.PRIVATE : req.visibility());
        projectRepository.saveAndFlush(project);

        ProjectMember ownerMember = new ProjectMember();
        ownerMember.setProject(project);
        ownerMember.setUser(owner);
        ownerMember.setRole(MemberRole.OWNER);
        projectMemberRepository.save(ownerMember);

        starterTemplateService.seedProjectFiles(project, owner);

        RoomSummaryDto roomSummary = null;
        if (Boolean.TRUE.equals(req.createRoom())) {
            CollaborationRoom room = new CollaborationRoom();
            room.setProject(project);
            room.setOwner(owner);
            room.setRoomCode(generateUniqueRoomCode());
            room.setName(project.getName() + " Room");
            room.setDescription("Collaborative room for " + project.getName());
            room.setPublicLinkEnabled(true);
            room.setDefaultLinkRole(MemberRole.EDITOR);
            roomRepository.save(room);

            RoomMember rm = new RoomMember();
            rm.setRoom(room);
            rm.setUser(owner);
            rm.setRole(MemberRole.OWNER);
            rm.setLastSeenAt(Instant.now());
            roomMemberRepository.save(rm);

            roomSummary = new RoomSummaryDto(
                    room.getId(),
                    room.getRoomCode(),
                    room.getName(),
                    room.getDescription(),
                    project.getId(),
                    project.getName(),
                    project.getPrimaryLanguage(),
                    owner.getId(),
                    owner.getDisplayName(),
                    1,
                    0,
                    MemberRole.OWNER,
                    room.isPublicLinkEnabled(),
                    room.getDefaultLinkRole(),
                    room.getCreatedAt(),
                    room.getUpdatedAt()
            );
        }

        eventBusService.publish(
                "project.updates",
                "project.created",
                owner.getId(),
                owner.getDisplayName(),
                owner.getDisplayName() + " created project \"" + project.getName() + "\"",
                project.getId(),
                roomSummary == null ? null : roomSummary.id(),
                Map.of("projectName", project.getName(), "language", project.getPrimaryLanguage())
        );

        Map<String, Object> response = new HashMap<>();
        response.put("project", toSummary(project, MemberRole.OWNER));
        response.put("room", roomSummary);
        return response;
    }

    @Transactional(readOnly = true)
    public ProjectDetailDto getProject(UUID userId, UUID projectId) {
        Project project = requireProject(projectId);
        MemberRole role = requireAccess(project, userId);
        List<FileNodeDto> nodes = projectFileRepository.findByProjectIdOrderByNodeTypeDescNameAsc(projectId)
                .stream()
                .map(this::toFileDto)
                .toList();
        return toDetail(project, role, nodes);
    }

    @Transactional
    public ProjectSummaryDto updateProject(UUID userId, UUID projectId, UpdateProjectRequest req) {
        Project project = requireProject(projectId);
        if (!project.getOwner().getId().equals(userId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Only the project owner can update project settings.");
        }
        if (req.name() != null) {
            String nextName = req.name().trim();
            if (nextName.isEmpty()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Project name cannot be empty.");
            }
            if (projectRepository.existsByOwnerIdAndNameIgnoreCase(userId, nextName, project.getId())) {
                throw new ApiException(
                        HttpStatus.CONFLICT,
                        "You already have a project named \"" + nextName + "\". Choose a different name.");
            }
            project.setName(nextName);
        }
        if (req.description() != null) {
            project.setDescription(req.description().trim());
        }
        if (req.primaryLanguage() != null && !req.primaryLanguage().isBlank()) {
            project.setPrimaryLanguage(req.primaryLanguage().trim().toLowerCase(Locale.ROOT));
        }
        if (req.visibility() != null) {
            project.setVisibility(req.visibility());
        }
        projectRepository.saveAndFlush(project);
        eventBusService.publish(
                "project.updates",
                "project.updated",
                userId,
                project.getOwner().getDisplayName(),
                "Updated project \"" + project.getName() + "\"",
                project.getId(),
                null,
                Map.of("projectName", project.getName())
        );
        return toSummary(project, MemberRole.OWNER);
    }

    @Transactional
    public void deleteProject(UUID userId, UUID projectId) {
        Project project = requireProject(projectId);
        if (!project.getOwner().getId().equals(userId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Only the project owner can delete this project.");
        }
        projectRepository.delete(project);
    }

    @Transactional
    public FileNodeDto createNode(UUID userId, UUID projectId, CreateFileNodeRequest req) {
        Project project = requireProject(projectId);
        MemberRole role = requireAccess(project, userId);
        if (!role.canEdit()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Editor permission required to create files or folders.");
        }

        String name = req.name().trim();
        if (name.isEmpty() || name.contains("/") || name.contains("\\")) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Provide a valid file or folder name without slashes.");
        }

        ProjectFile parent = null;
        if (req.parentId() != null) {
            parent = projectFileRepository.findById(req.parentId())
                    .filter(f -> f.getProject().getId().equals(projectId) && f.getNodeType() == FileNodeType.FOLDER)
                    .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "Parent folder not found."));
        }

        if (projectFileRepository.existsSiblingWithName(projectId, req.parentId(), name, null)) {
            throw new ApiException(HttpStatus.CONFLICT, "An item with that name already exists in this folder.");
        }

        User actor = authService.requireUser(userId);
        ProjectFile node = new ProjectFile();
        node.setProject(project);
        node.setParent(parent);
        node.setName(name);
        node.setNodeType(req.nodeType());
        node.setLanguage(req.nodeType() == FileNodeType.FILE
                ? (req.language() != null && !req.language().isBlank() ? req.language() : detectLanguage(name))
                : null);
        node.setContent(req.nodeType() == FileNodeType.FILE ? (req.content() == null ? "" : req.content()) : null);
        node.setUpdatedByUser(actor);
        node = projectFileRepository.save(node);
        project.setUpdatedAt(Instant.now());

        FileNodeDto dto = toFileDto(node);
        broadcastNodeChange(projectId, "create", dto, actor.getDisplayName());
        return dto;
    }

    @Transactional
    public FileNodeDto updateNode(UUID userId, UUID projectId, UUID nodeId, UpdateFileNodeRequest req) {
        Project project = requireProject(projectId);
        MemberRole role = requireAccess(project, userId);
        if (!role.canEdit()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Editor permission required to modify files.");
        }

        ProjectFile node = projectFileRepository.findById(nodeId)
                .filter(f -> f.getProject().getId().equals(projectId))
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "File or folder not found."));

        if (req.name() != null && !req.name().isBlank()) {
            String nextName = req.name().trim();
            if (nextName.contains("/") || nextName.contains("\\")) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Name must not contain slashes.");
            }
            UUID parentId = node.getParent() == null ? null : node.getParent().getId();
            if (projectFileRepository.existsSiblingWithName(projectId, parentId, nextName, node.getId())) {
                throw new ApiException(HttpStatus.CONFLICT, "An item with that name already exists in this folder.");
            }
            node.setName(nextName);
            if (node.getNodeType() == FileNodeType.FILE) {
                node.setLanguage(detectLanguage(nextName));
            }
        }
        if (req.language() != null && node.getNodeType() == FileNodeType.FILE) {
            node.setLanguage(req.language());
        }
        if (req.content() != null && node.getNodeType() == FileNodeType.FILE) {
            node.setContent(req.content());
        }

        User actor = authService.requireUser(userId);
        node.setUpdatedByUser(actor);
        project.setUpdatedAt(Instant.now());

        FileNodeDto dto = toFileDto(node);
        broadcastNodeChange(projectId, "update", dto, actor.getDisplayName());
        return dto;
    }

    @Transactional
    public List<UUID> deleteNode(UUID userId, UUID projectId, UUID nodeId) {
        Project project = requireProject(projectId);
        MemberRole role = requireAccess(project, userId);
        if (!role.canEdit()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Editor permission required to delete items.");
        }
        List<ProjectFile> allNodes = projectFileRepository.findByProjectIdOrderByNodeTypeDescNameAsc(projectId);
        ProjectFile target = allNodes.stream()
                .filter(f -> f.getId().equals(nodeId))
                .findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "File or folder not found."));

        List<UUID> deletedIds = new ArrayList<>();
        collectSubtreeIds(target.getId(), allNodes, deletedIds);

        projectFileRepository.delete(target);
        project.setUpdatedAt(Instant.now());

        User actor = authService.requireUser(userId);
        for (UUID id : deletedIds) {
            broadcastNodeChange(projectId, "delete", Map.of("id", id.toString()), actor.getDisplayName());
        }
        return deletedIds;
    }

    private void collectSubtreeIds(UUID parentId, List<ProjectFile> all, List<UUID> out) {
        out.add(parentId);
        for (ProjectFile f : all) {
            if (f.getParent() != null && parentId.equals(f.getParent().getId())) {
                collectSubtreeIds(f.getId(), all, out);
            }
        }
    }

    private void broadcastNodeChange(UUID projectId, String action, Object payload, String actorName) {
        List<UUID> roomIds = roomRepository.findByProjectId(projectId).stream()
                .map(CollaborationRoom::getId)
                .toList();
        if (!roomIds.isEmpty()) {
            wsRegistry.broadcastNodeChange(roomIds, action, payload, actorName);
        }
    }

    public Project requireProject(UUID projectId) {
        return projectRepository.findById(projectId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Project not found."));
    }

    public MemberRole resolveRole(Project project, UUID userId) {
        if (project.getOwner().getId().equals(userId)) {
            return MemberRole.OWNER;
        }
        return projectMemberRepository.findByProjectIdAndUserId(project.getId(), userId)
                .map(ProjectMember::getRole)
                .orElse(null);
    }

    public MemberRole requireAccess(Project project, UUID userId) {
        MemberRole role = resolveRole(project, userId);
        if (role == null) {
            throw new ApiException(HttpStatus.FORBIDDEN, "You do not have access to this project.");
        }
        return role;
    }

    public ProjectSummaryDto toSummary(Project p, MemberRole role) {
        long files = projectFileRepository.countByProjectIdAndNodeType(p.getId(), FileNodeType.FILE);
        long rooms = roomRepository.countByProjectId(p.getId());
        return new ProjectSummaryDto(
                p.getId(),
                p.getName(),
                p.getDescription(),
                p.getPrimaryLanguage(),
                p.getVisibility(),
                p.getOwner().getId(),
                p.getOwner().getDisplayName(),
                files,
                rooms,
                role,
                role == MemberRole.OWNER,
                p.getCreatedAt(),
                p.getUpdatedAt()
        );
    }

    private ProjectDetailDto toDetail(Project p, MemberRole role, List<FileNodeDto> nodes) {
        long files = projectFileRepository.countByProjectIdAndNodeType(p.getId(), FileNodeType.FILE);
        long rooms = roomRepository.countByProjectId(p.getId());
        return new ProjectDetailDto(
                p.getId(),
                p.getName(),
                p.getDescription(),
                p.getPrimaryLanguage(),
                p.getVisibility(),
                p.getOwner().getId(),
                p.getOwner().getDisplayName(),
                files,
                rooms,
                role,
                role == MemberRole.OWNER,
                p.getCreatedAt(),
                p.getUpdatedAt(),
                nodes
        );
    }

    public FileNodeDto toFileDto(ProjectFile f) {
        return new FileNodeDto(
                f.getId(),
                f.getProject().getId(),
                f.getParent() == null ? null : f.getParent().getId(),
                f.getName(),
                f.getNodeType(),
                f.getLanguage(),
                f.getContent(),
                f.getVersion(),
                f.getUpdatedAt(),
                f.getUpdatedByUser() == null ? null : f.getUpdatedByUser().getDisplayName()
        );
    }

    private String generateUniqueRoomCode() {
        String candidate;
        do {
            StringBuilder sb = new StringBuilder(7);
            for (int i = 0; i < 6; i++) {
                if (i == 3) sb.append('-');
                sb.append(CODE_ALPHABET.charAt(random.nextInt(CODE_ALPHABET.length())));
            }
            candidate = sb.toString();
        } while (roomRepository.existsByRoomCodeIgnoreCase(candidate));
        return candidate;
    }

    private String detectLanguage(String fileName) {
        String lower = fileName.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "typescript";
        if (lower.endsWith(".js") || lower.endsWith(".jsx")) return "javascript";
        if (lower.endsWith(".py")) return "python";
        if (lower.endsWith(".java")) return "java";
        if (lower.endsWith(".cpp") || lower.endsWith(".cc") || lower.endsWith(".h")) return "cpp";
        if (lower.endsWith(".go")) return "go";
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
        if (lower.endsWith(".css") || lower.endsWith(".scss")) return "css";
        if (lower.endsWith(".json")) return "json";
        if (lower.endsWith(".md")) return "markdown";
        if (lower.endsWith(".sql")) return "sql";
        if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "yaml";
        if (lower.endsWith(".sh")) return "shell";
        return "plaintext";
    }
}
