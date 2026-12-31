package com.wecode.service;

import com.wecode.domain.entity.CollaborationRoom;
import com.wecode.domain.entity.Invitation;
import com.wecode.domain.entity.Notification;
import com.wecode.domain.entity.Project;
import com.wecode.domain.entity.ProjectFile;
import com.wecode.domain.entity.ProjectMember;
import com.wecode.domain.entity.RoomMember;
import com.wecode.domain.entity.User;
import com.wecode.domain.enums.FileNodeType;
import com.wecode.domain.enums.InvitationStatus;
import com.wecode.domain.enums.MemberRole;
import com.wecode.domain.enums.NotificationCategory;
import com.wecode.domain.enums.ProjectVisibility;
import com.wecode.dto.WeCodeDtos.CreateRoomRequest;
import com.wecode.dto.WeCodeDtos.FileNodeDto;
import com.wecode.dto.WeCodeDtos.InvitationDto;
import com.wecode.dto.WeCodeDtos.InviteMemberRequest;
import com.wecode.dto.WeCodeDtos.NotificationDto;
import com.wecode.dto.WeCodeDtos.RoomDetailDto;
import com.wecode.dto.WeCodeDtos.RoomMemberDto;
import com.wecode.dto.WeCodeDtos.RoomSummaryDto;
import com.wecode.dto.WeCodeDtos.SaveRoomRequest;
import com.wecode.dto.WeCodeDtos.UpdateRoomRequest;
import com.wecode.exception.ApiException;
import com.wecode.repository.CollaborationRoomRepository;
import com.wecode.repository.InvitationRepository;
import com.wecode.repository.NotificationRepository;
import com.wecode.repository.ProjectFileRepository;
import com.wecode.repository.ProjectMemberRepository;
import com.wecode.repository.RoomMemberRepository;
import com.wecode.repository.UserRepository;
import com.wecode.websocket.WsSessionRegistry;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RoomService {

    private static final String CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private final SecureRandom random = new SecureRandom();

    private final CollaborationRoomRepository roomRepository;
    private final RoomMemberRepository roomMemberRepository;
    private final ProjectMemberRepository projectMemberRepository;
    private final ProjectFileRepository projectFileRepository;
    private final InvitationRepository invitationRepository;
    private final NotificationRepository notificationRepository;
    private final UserRepository userRepository;
    private final ProjectService projectService;
    private final AuthService authService;
    private final EventBusService eventBusService;
    private final WsSessionRegistry wsRegistry;

    public RoomService(
            CollaborationRoomRepository roomRepository,
            RoomMemberRepository roomMemberRepository,
            ProjectMemberRepository projectMemberRepository,
            ProjectFileRepository projectFileRepository,
            InvitationRepository invitationRepository,
            NotificationRepository notificationRepository,
            UserRepository userRepository,
            ProjectService projectService,
            AuthService authService,
            EventBusService eventBusService,
            WsSessionRegistry wsRegistry) {
        this.roomRepository = roomRepository;
        this.roomMemberRepository = roomMemberRepository;
        this.projectMemberRepository = projectMemberRepository;
        this.projectFileRepository = projectFileRepository;
        this.invitationRepository = invitationRepository;
        this.notificationRepository = notificationRepository;
        this.userRepository = userRepository;
        this.projectService = projectService;
        this.authService = authService;
        this.eventBusService = eventBusService;
        this.wsRegistry = wsRegistry;
    }

    @Transactional(readOnly = true)
    public List<RoomSummaryDto> listRooms(UUID userId) {
        return roomRepository.findAccessibleByUserId(userId).stream()
                .map(r -> toSummary(r, resolveRole(r, userId)))
                .toList();
    }

    @Transactional
    public RoomDetailDto createRoom(UUID userId, CreateRoomRequest req) {
        Project project = projectService.requireProject(req.projectId());
        if (!project.getOwner().getId().equals(userId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Only the project owner can create rooms for this project.");
        }
        User owner = authService.requireUser(userId);
        String roomName = req.name().trim();
        if (roomName.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Room name cannot be empty.");
        }
        if (roomRepository.existsByProjectIdAndNameIgnoreCase(project.getId(), roomName, null)) {
            throw new ApiException(
                    HttpStatus.CONFLICT,
                    "A room named \"" + roomName + "\" already exists in this project. Choose a different name.");
        }

        CollaborationRoom room = new CollaborationRoom();
        room.setProject(project);
        room.setOwner(owner);
        room.setRoomCode(generateUniqueRoomCode());
        room.setName(roomName);
        room.setDescription(req.description() == null ? "" : req.description().trim());
        room.setPublicLinkEnabled(req.isPublicLinkEnabled() == null || req.isPublicLinkEnabled());
        room.setDefaultLinkRole(req.defaultLinkRole() == MemberRole.VIEWER ? MemberRole.VIEWER : MemberRole.EDITOR);
        roomRepository.saveAndFlush(room);

        RoomMember ownerMember = new RoomMember();
        ownerMember.setRoom(room);
        ownerMember.setUser(owner);
        ownerMember.setRole(MemberRole.OWNER);
        ownerMember.setLastSeenAt(Instant.now());
        roomMemberRepository.save(ownerMember);

        eventBusService.publish(
                "collaboration.activity",
                "room.created",
                owner.getId(),
                owner.getDisplayName(),
                owner.getDisplayName() + " created room \"" + room.getName() + "\"",
                project.getId(),
                room.getId(),
                Map.of("roomCode", room.getRoomCode())
        );

        return toDetail(room, MemberRole.OWNER);
    }

    @Transactional(readOnly = true)
    public RoomDetailDto getRoom(UUID userId, UUID roomId) {
        CollaborationRoom room = requireRoom(roomId);
        MemberRole role = requireAccess(room, userId);
        return toDetail(room, role);
    }

    @Transactional
    public RoomDetailDto joinByCode(UUID userId, String rawCode) {
        String formatted = normalizeRoomCode(rawCode);
        CollaborationRoom room = roomRepository.findByRoomCodeIgnoreCase(formatted)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "No room found with that invitation code."));
        User user = authService.requireUser(userId);

        MemberRole role = resolveRole(room, userId);
        if (role == null) {
            Optional<Invitation> pendingOpt = invitationRepository
                    .findByRoomIdAndInviteeEmailIgnoreCaseAndStatus(room.getId(), user.getEmail(), InvitationStatus.PENDING);

            if (pendingOpt.isPresent()) {
                Invitation inv = pendingOpt.get();
                inv.setStatus(InvitationStatus.ACCEPTED);
                inv.setInviteeUser(user);
                inv.setRespondedAt(Instant.now());
                role = inv.getRole();
                syncInvitationNotifications(inv.getId());
            } else if (room.isPublicLinkEnabled()) {
                role = room.getDefaultLinkRole();
            } else {
                throw new ApiException(HttpStatus.FORBIDDEN, "This room requires a direct invitation to join.");
            }

            addRoomAndProjectMember(room, user, role);
            wsRegistry.broadcastRoomMembersChanged(room.getId());

            if (!room.getOwner().getId().equals(userId)) {
                Notification notif = new Notification();
                notif.setUser(room.getOwner());
                notif.setActor(user);
                notif.setTopic("collaboration.activity");
                notif.setCategory(NotificationCategory.ACTIVITY);
                notif.setTitle(user.getDisplayName() + " joined " + room.getName());
                notif.setBody(user.getDisplayName() + " entered the room as " + role.toJson() + ".");
                notif.setProject(room.getProject());
                notif.setRoom(room);
                notificationRepository.save(notif);

                wsRegistry.sendToUser(
                        room.getOwner().getId(),
                        Map.of("type", "notification:new", "notification", toNotificationDto(notif))
                );
            }

            eventBusService.publish(
                    "collaboration.activity",
                    "room.joined",
                    user.getId(),
                    user.getDisplayName(),
                    user.getDisplayName() + " joined room \"" + room.getName() + "\"",
                    room.getProject().getId(),
                    room.getId(),
                    Map.of("role", role.toJson())
            );
        }

        return toDetail(room, role);
    }

    @Transactional
    public RoomDetailDto updateRoom(UUID userId, UUID roomId, UpdateRoomRequest req) {
        CollaborationRoom room = requireRoom(roomId);
        MemberRole role = requireAccess(room, userId);
        if (!role.canManage()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Only owners or admins can update room settings.");
        }
        if (req.name() != null) {
            String nextName = req.name().trim();
            if (nextName.isEmpty()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Room name cannot be empty.");
            }
            if (roomRepository.existsByProjectIdAndNameIgnoreCase(
                    room.getProject().getId(), nextName, room.getId())) {
                throw new ApiException(
                        HttpStatus.CONFLICT,
                        "A room named \"" + nextName + "\" already exists in this project. Choose a different name.");
            }
            room.setName(nextName);
        }
        if (req.description() != null) {
            room.setDescription(req.description().trim());
        }
        if (req.isPublicLinkEnabled() != null) {
            room.setPublicLinkEnabled(req.isPublicLinkEnabled());
        }
        if (req.defaultLinkRole() == MemberRole.EDITOR || req.defaultLinkRole() == MemberRole.VIEWER) {
            room.setDefaultLinkRole(req.defaultLinkRole());
        }
        roomRepository.saveAndFlush(room);
        return toDetail(room, role);
    }

    @Transactional
    public void deleteRoom(UUID userId, UUID roomId) {
        CollaborationRoom room = requireRoom(roomId);
        if (!room.getOwner().getId().equals(userId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Only the room owner can delete this room.");
        }
        wsRegistry.clearBufferedYjsUpdates(roomId);
        roomRepository.delete(room);
    }

    @Transactional
    public void saveYjsState(UUID userId, UUID roomId, String base64State) {
        CollaborationRoom room = requireRoom(roomId);
        MemberRole role = requireAccess(room, userId);
        if (!role.canEdit()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Editor permission required to save room state.");
        }
        try {
            byte[] decoded = (base64State == null || base64State.isBlank()) ? null : Base64.getDecoder().decode(base64State);
            room.setYjsState(decoded);
            room.setUpdatedAt(Instant.now());
            wsRegistry.clearBufferedYjsUpdates(roomId);
        } catch (IllegalArgumentException ex) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid base64 Yjs snapshot payload.");
        }
    }

    @Transactional
    public Instant saveRoomSnapshot(UUID userId, UUID roomId, SaveRoomRequest req) {
        CollaborationRoom room = requireRoom(roomId);
        MemberRole role = requireAccess(room, userId);
        if (!role.canEdit()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Editor permission required to save room state.");
        }
        User actor = authService.requireUser(userId);
        if (req != null && req.yjsStateBase64() != null && !req.yjsStateBase64().isBlank()) {
            try {
                room.setYjsState(Base64.getDecoder().decode(req.yjsStateBase64()));
                wsRegistry.clearBufferedYjsUpdates(roomId);
            } catch (IllegalArgumentException ex) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid base64 Yjs snapshot payload.");
            }
        }
        if (req != null && req.files() != null) {
            UUID projectId = room.getProject().getId();
            for (SaveRoomRequest.FileContentUpdate f : req.files()) {
                Optional<ProjectFile> nodeOpt = projectFileRepository.findById(f.id());
                if (nodeOpt.isPresent()) {
                    ProjectFile node = nodeOpt.get();
                    if (node.getProject().getId().equals(projectId) && node.getNodeType() == FileNodeType.FILE) {
                        node.setContent(f.content() == null ? "" : f.content());
                        node.setUpdatedByUser(actor);
                    }
                }
            }
        }
        Instant savedAt = Instant.now();
        room.setUpdatedAt(savedAt);
        room.getProject().setUpdatedAt(savedAt);
        return savedAt;
    }

    @Transactional
    public InvitationDto inviteMember(UUID userId, UUID roomId, InviteMemberRequest req) {
        CollaborationRoom room = requireRoom(roomId);
        MemberRole callerRole = requireAccess(room, userId);
        if (!callerRole.canManage()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Only owners or admins can invite collaborators.");
        }

        User inviter = authService.requireUser(userId);
        String targetInput = req.email().trim().toLowerCase(Locale.ROOT);
        Optional<User> targetUserOpt = userRepository.findByEmailIgnoreCase(targetInput)
                .or(() -> userRepository.findByUsernameIgnoreCase(targetInput));

        String inviteeEmail = targetUserOpt.map(User::getEmail).orElse(targetInput);
        if (targetUserOpt.isEmpty() && !inviteeEmail.contains("@")) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "User not found. Enter a registered username or valid email.");
        }
        if (targetUserOpt.isPresent() && roomMemberRepository.existsByRoomIdAndUserId(roomId, targetUserOpt.get().getId())) {
            throw new ApiException(HttpStatus.CONFLICT, "That user is already a member of this room.");
        }
        if (invitationRepository.existsByRoomIdAndInviteeEmailIgnoreCaseAndStatus(roomId, inviteeEmail, InvitationStatus.PENDING)) {
            throw new ApiException(HttpStatus.CONFLICT, "A pending invitation already exists for this email.");
        }

        MemberRole inviteRole = (req.role() == MemberRole.ADMIN || req.role() == MemberRole.VIEWER)
                ? req.role()
                : MemberRole.EDITOR;

        Invitation inv = new Invitation();
        inv.setRoom(room);
        inv.setInviter(inviter);
        inv.setInviteeUser(targetUserOpt.orElse(null));
        inv.setInviteeEmail(inviteeEmail);
        inv.setRole(inviteRole);
        inv.setStatus(InvitationStatus.PENDING);
        inv.setMessage(req.message() == null ? "" : req.message().trim());
        invitationRepository.save(inv);

        if (targetUserOpt.isPresent()) {
            Notification notif = new Notification();
            notif.setUser(targetUserOpt.get());
            notif.setActor(inviter);
            notif.setTopic("room.invitations");
            notif.setCategory(NotificationCategory.INVITATION);
            notif.setTitle("Invitation to " + room.getName());
            notif.setBody(inviter.getDisplayName() + " invited you to collaborate on " + room.getProject().getName() + " as " + inviteRole.toJson() + ".");
            notif.setProject(room.getProject());
            notif.setRoom(room);
            notif.setInvitation(inv);
            notificationRepository.save(notif);

            wsRegistry.sendToUser(
                    targetUserOpt.get().getId(),
                    Map.of("type", "notification:new", "notification", toNotificationDto(notif))
            );
        }

        eventBusService.publish(
                "room.invitations",
                "invitation.sent",
                inviter.getId(),
                inviter.getDisplayName(),
                inviter.getDisplayName() + " invited " + inviteeEmail + " to " + room.getName(),
                room.getProject().getId(),
                roomId,
                Map.of("invitationId", inv.getId().toString(), "role", inviteRole.toJson())
        );

        return toInvitationDto(inv);
    }

    @Transactional
    public RoomDetailDto updateMemberRole(UUID userId, UUID roomId, UUID targetUserId, MemberRole nextRole) {
        CollaborationRoom room = requireRoom(roomId);
        MemberRole callerRole = requireAccess(room, userId);
        if (!callerRole.canManage()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Only owners or admins can update member roles.");
        }
        if (nextRole == MemberRole.OWNER) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Cannot assign OWNER role through this endpoint.");
        }
        RoomMember member = roomMemberRepository.findByRoomIdAndUserId(roomId, targetUserId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Member not found."));
        if (member.getRole() == MemberRole.OWNER) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "The room owner role cannot be modified.");
        }
        member.setRole(nextRole);
        wsRegistry.updateUserRoleInRoom(roomId, targetUserId, nextRole);
        wsRegistry.broadcastRoomMembersChanged(roomId);
        return toDetail(room, callerRole);
    }

    @Transactional
    public void removeMember(UUID userId, UUID roomId, UUID targetUserId) {
        CollaborationRoom room = requireRoom(roomId);
        boolean isSelf = userId.equals(targetUserId);
        MemberRole callerRole = requireAccess(room, userId);
        if (!isSelf && !callerRole.canManage()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Insufficient permissions to remove this member.");
        }
        if (room.getOwner().getId().equals(targetUserId)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "The room owner cannot be removed.");
        }
        RoomMember member = roomMemberRepository.findByRoomIdAndUserId(roomId, targetUserId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Member not found."));
        roomMemberRepository.delete(member);
        wsRegistry.removeUserFromRoom(roomId, targetUserId);
        wsRegistry.broadcastRoomMembersChanged(roomId);
    }

    public void addRoomAndProjectMember(CollaborationRoom room, User user, MemberRole role) {
        if (!roomMemberRepository.existsByRoomIdAndUserId(room.getId(), user.getId())) {
            RoomMember rm = new RoomMember();
            rm.setRoom(room);
            rm.setUser(user);
            rm.setRole(role);
            rm.setLastSeenAt(Instant.now());
            roomMemberRepository.save(rm);
        }
        Project project = room.getProject();
        if (!project.getOwner().getId().equals(user.getId())
                && !projectMemberRepository.existsByProjectIdAndUserId(project.getId(), user.getId())) {
            ProjectMember pm = new ProjectMember();
            pm.setProject(project);
            pm.setUser(user);
            pm.setRole(role);
            projectMemberRepository.save(pm);
            project.setVisibility(ProjectVisibility.SHARED);
        }
    }

    public void syncInvitationNotifications(UUID invitationId) {
        for (Notification n : notificationRepository.findByInvitationId(invitationId)) {
            n.setRead(true);
        }
    }

    public CollaborationRoom requireRoom(UUID roomId) {
        return roomRepository.findById(roomId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Collaboration room not found."));
    }

    public MemberRole resolveRole(CollaborationRoom room, UUID userId) {
        if (room.getOwner().getId().equals(userId)) {
            return MemberRole.OWNER;
        }
        return roomMemberRepository.findByRoomIdAndUserId(room.getId(), userId)
                .map(RoomMember::getRole)
                .orElse(null);
    }

    public MemberRole requireAccess(CollaborationRoom room, UUID userId) {
        MemberRole role = resolveRole(room, userId);
        if (role == null) {
            throw new ApiException(HttpStatus.FORBIDDEN, "You do not have access to this room.");
        }
        return role;
    }

    public RoomSummaryDto toSummary(CollaborationRoom r, MemberRole myRole) {
        long count = roomMemberRepository.countByRoomId(r.getId());
        int active = wsRegistry.getActiveCount(r.getId());
        return new RoomSummaryDto(
                r.getId(),
                r.getRoomCode(),
                r.getName(),
                r.getDescription(),
                r.getProject().getId(),
                r.getProject().getName(),
                r.getProject().getPrimaryLanguage(),
                r.getOwner().getId(),
                r.getOwner().getDisplayName(),
                count,
                active,
                myRole,
                r.isPublicLinkEnabled(),
                r.getDefaultLinkRole(),
                r.getCreatedAt(),
                r.getUpdatedAt()
        );
    }

    private RoomDetailDto toDetail(CollaborationRoom r, MemberRole myRole) {
        long count = roomMemberRepository.countByRoomId(r.getId());
        int active = wsRegistry.getActiveCount(r.getId());
        List<RoomMemberDto> members = roomMemberRepository.findByRoomIdWithUser(r.getId()).stream()
                .map(rm -> new RoomMemberDto(
                        rm.getUser().getId(),
                        rm.getUser().getUsername(),
                        rm.getUser().getDisplayName(),
                        rm.getUser().getEmail(),
                        rm.getUser().getAvatarColor(),
                        rm.getRole(),
                        rm.getJoinedAt(),
                        rm.getLastSeenAt()
                ))
                .toList();

        List<FileNodeDto> nodes = projectFileRepository
                .findByProjectIdOrderByNodeTypeDescNameAsc(r.getProject().getId())
                .stream()
                .map(projectService::toFileDto)
                .toList();

        String yjsBase64 = r.getYjsState() == null ? null : Base64.getEncoder().encodeToString(r.getYjsState());
        return new RoomDetailDto(
                r.getId(),
                r.getRoomCode(),
                r.getName(),
                r.getDescription(),
                r.getProject().getId(),
                r.getProject().getName(),
                r.getProject().getPrimaryLanguage(),
                r.getOwner().getId(),
                r.getOwner().getDisplayName(),
                count,
                active,
                myRole,
                r.isPublicLinkEnabled(),
                r.getDefaultLinkRole(),
                r.getCreatedAt(),
                r.getUpdatedAt(),
                members,
                nodes,
                yjsBase64
        );
    }

    public InvitationDto toInvitationDto(Invitation inv) {
        return new InvitationDto(
                inv.getId(),
                inv.getRoom().getId(),
                inv.getRoom().getRoomCode(),
                inv.getRoom().getName(),
                inv.getRoom().getProject().getName(),
                inv.getInviter().getId(),
                inv.getInviter().getDisplayName(),
                inv.getInviteeEmail(),
                inv.getInviteeUser() == null ? null : inv.getInviteeUser().getId(),
                inv.getRole(),
                inv.getStatus(),
                inv.getMessage(),
                inv.getCreatedAt(),
                inv.getRespondedAt()
        );
    }

    public NotificationDto toNotificationDto(Notification n) {
        return new NotificationDto(
                n.getId(),
                n.getUser().getId(),
                n.getTopic(),
                n.getCategory(),
                n.getTitle(),
                n.getBody(),
                n.isRead(),
                n.getProject() == null ? null : n.getProject().getId(),
                n.getRoom() == null ? null : n.getRoom().getId(),
                n.getRoom() == null ? null : n.getRoom().getRoomCode(),
                n.getInvitation() == null ? null : n.getInvitation().getId(),
                n.getInvitation() == null ? null : n.getInvitation().getStatus(),
                n.getActor() == null ? null : n.getActor().getDisplayName(),
                n.getActor() == null ? null : n.getActor().getAvatarColor(),
                n.getMetadataJson(),
                n.getCreatedAt()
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

    private String normalizeRoomCode(String raw) {
        String cleaned = raw.trim().toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]", "");
        if (cleaned.length() == 6) {
            return cleaned.substring(0, 3) + "-" + cleaned.substring(3);
        }
        return raw.trim().toUpperCase(Locale.ROOT);
    }
}
