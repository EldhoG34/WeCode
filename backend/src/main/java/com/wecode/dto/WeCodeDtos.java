package com.wecode.dto;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.wecode.domain.enums.AiMessageRole;
import com.wecode.domain.enums.AiTaskMode;
import com.wecode.domain.enums.FileNodeType;
import com.wecode.domain.enums.InvitationStatus;
import com.wecode.domain.enums.MemberRole;
import com.wecode.domain.enums.NotificationCategory;
import com.wecode.domain.enums.ProjectVisibility;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class WeCodeDtos {

    private WeCodeDtos() {}

    // --- Auth & User ---
    public record RegisterRequest(
            @NotBlank @Size(min = 2, max = 80) String displayName,
            @Size(max = 32) String username,
            @NotBlank @Email @Size(max = 255) String email,
            @NotBlank @Size(min = 6, max = 128) String password
    ) {}

    public record LoginRequest(
            @NotBlank String email,
            @NotBlank String password
    ) {}

    public record UpdateProfileRequest(
            @Size(min = 2, max = 80) String displayName,
            @Size(max = 280) String bio,
            @Pattern(regexp = "^#[0-9A-Fa-f]{6}$", message = "avatarColor must be a 6-digit hex color") String avatarColor
    ) {}

    public record UserDto(
            UUID id,
            String username,
            String displayName,
            String email,
            String avatarColor,
            String bio,
            Instant createdAt
    ) {}

    public record AuthResponse(String token, UserDto user) {}

    // --- Projects & Files ---
    public record CreateProjectRequest(
            @NotBlank @Size(min = 2, max = 100) String name,
            @Size(max = 500) String description,
            @Size(max = 32) String primaryLanguage,
            ProjectVisibility visibility,
            Boolean createRoom
    ) {}

    public record UpdateProjectRequest(
            @Size(min = 2, max = 100) String name,
            @Size(max = 500) String description,
            @Size(max = 32) String primaryLanguage,
            ProjectVisibility visibility
    ) {}

    public record ProjectSummaryDto(
            UUID id,
            String name,
            String description,
            String primaryLanguage,
            ProjectVisibility visibility,
            UUID ownerId,
            String ownerName,
            long fileCount,
            long roomCount,
            MemberRole role,
            boolean isOwner,
            Instant createdAt,
            Instant updatedAt
    ) {}

    public record FileNodeDto(
            UUID id,
            UUID projectId,
            UUID parentId,
            String name,
            @JsonProperty("type") FileNodeType nodeType,
            String language,
            String content,
            Long version,
            Instant updatedAt,
            String updatedBy
    ) {}

    public record ProjectDetailDto(
            UUID id,
            String name,
            String description,
            String primaryLanguage,
            ProjectVisibility visibility,
            UUID ownerId,
            String ownerName,
            long fileCount,
            long roomCount,
            MemberRole role,
            boolean isOwner,
            Instant createdAt,
            Instant updatedAt,
            List<FileNodeDto> nodes
    ) {}

    public record CreateFileNodeRequest(
            UUID parentId,
            @NotBlank @Size(max = 160) String name,
            @NotNull @JsonProperty("type") @JsonAlias("nodeType") FileNodeType nodeType,
            @Size(max = 32) String language,
            String content
    ) {}

    public record UpdateFileNodeRequest(
            @Size(max = 160) String name,
            @Size(max = 32) String language,
            String content
    ) {}

    // --- Rooms & Members ---
    public record CreateRoomRequest(
            @NotNull UUID projectId,
            @NotBlank @Size(min = 2, max = 100) String name,
            @Size(max = 500) String description,
            Boolean isPublicLinkEnabled,
            MemberRole defaultLinkRole
    ) {}

    public record UpdateRoomRequest(
            @Size(min = 2, max = 100) String name,
            @Size(max = 500) String description,
            Boolean isPublicLinkEnabled,
            MemberRole defaultLinkRole
    ) {}

    public record JoinRoomRequest(@NotBlank @Size(max = 20) String code) {}

    public record SaveYjsStateRequest(String yjsStateBase64) {}

    public record SaveRoomRequest(
            String yjsStateBase64,
            List<FileContentUpdate> files
    ) {
        public record FileContentUpdate(@NotNull UUID id, String content) {}
    }

    public record RoomMemberDto(
            UUID userId,
            String username,
            String displayName,
            String email,
            String avatarColor,
            MemberRole role,
            Instant joinedAt,
            Instant lastSeenAt
    ) {}

    public record RoomSummaryDto(
            UUID id,
            @JsonProperty("code") String roomCode,
            String name,
            String description,
            UUID projectId,
            String projectName,
            String primaryLanguage,
            UUID ownerId,
            String ownerName,
            long memberCount,
            int activeCount,
            MemberRole myRole,
            boolean isPublicLinkEnabled,
            MemberRole defaultLinkRole,
            Instant createdAt,
            Instant updatedAt
    ) {}

    public record RoomDetailDto(
            UUID id,
            @JsonProperty("code") String roomCode,
            String name,
            String description,
            UUID projectId,
            String projectName,
            String primaryLanguage,
            UUID ownerId,
            String ownerName,
            long memberCount,
            int activeCount,
            MemberRole myRole,
            boolean isPublicLinkEnabled,
            MemberRole defaultLinkRole,
            Instant createdAt,
            Instant updatedAt,
            List<RoomMemberDto> members,
            List<FileNodeDto> nodes,
            String yjsStateBase64
    ) {}

    public record InviteMemberRequest(
            @NotBlank @Size(max = 255) String email,
            MemberRole role,
            @Size(max = 280) String message
    ) {}

    public record UpdateMemberRoleRequest(@NotNull MemberRole role) {}

    // --- Room Chat ---
    public record CodeSnippetDto(
            @NotBlank @Size(max = 160) String fileName,
            @Size(max = 32) String language,
            @NotBlank @Size(max = 20000) String code
    ) {}

    public record SendChatMessageRequest(
            @NotBlank @Size(max = 4000) String text,
            CodeSnippetDto codeSnippet
    ) {}

    public record ChatMessageDto(
            UUID id,
            UUID roomId,
            UUID userId,
            String username,
            String displayName,
            String avatarColor,
            String text,
            CodeSnippetDto codeSnippet,
            List<String> mentions,
            Instant createdAt
    ) {}

    // --- Invitations ---
    public record InvitationDto(
            UUID id,
            UUID roomId,
            String roomCode,
            String roomName,
            String projectName,
            UUID inviterId,
            String inviterName,
            String inviteeEmail,
            UUID inviteeUserId,
            MemberRole role,
            InvitationStatus status,
            String message,
            Instant createdAt,
            Instant respondedAt
    ) {}

    public record RespondInvitationRequest(@NotBlank String action) {}

    // --- Notifications & Events ---
    public record NotificationDto(
            UUID id,
            UUID userId,
            String topic,
            NotificationCategory category,
            String title,
            String body,
            boolean read,
            UUID projectId,
            UUID roomId,
            String roomCode,
            UUID invitationId,
            InvitationStatus invitationStatus,
            String actorName,
            String actorColor,
            String metadataJson,
            Instant createdAt
    ) {}

    public record BrokerEventDto(
            UUID id,
            String topic,
            int partition,
            long offset,
            String key,
            String eventType,
            UUID actorId,
            String actorName,
            String summary,
            UUID roomId,
            UUID projectId,
            Map<String, Object> payload,
            Instant createdAt
    ) {}

    // --- Code Execution ---
    public record ExecuteCodeRequest(
            @NotNull @Size(max = 200000) String code,
            @Size(max = 32) String language,
            UUID roomId,
            @Size(max = 160) String fileName,
            @Size(max = 65536) String stdin,
            @Size(max = 64) List<@Size(max = 512) String> args
    ) {
        public ExecuteCodeRequest(String code, String language, UUID roomId, String fileName) {
            this(code, language, roomId, fileName, null, List.of());
        }
    }

    public record ExecutionResultDto(
            boolean ok,
            String mode,
            String language,
            String stdout,
            String stderr,
            String returnValue,
            long durationMs,
            int exitCode,
            String previewHtml,
            List<Map<String, Object>> diagnostics,
            String summary
    ) {}

    // --- AI Streaming & History ---
    public record AiStreamRequest(
            String mode,
            @NotBlank @Size(max = 16000) String prompt,
            String fileName,
            String language,
            String code,
            String selectedCode,
            String lastError,
            List<HistoryItem> history
    ) {
        public record HistoryItem(String role, String content) {}
    }

    public record CreateAiConversationRequest(
            UUID projectId,
            UUID roomId,
            @NotBlank @Size(max = 160) String title,
            @NotBlank @Size(max = 64) String model
    ) {}

    public record AiConversationDto(
            UUID id,
            UUID userId,
            UUID projectId,
            UUID roomId,
            String title,
            String model,
            Instant createdAt,
            Instant updatedAt
    ) {}

    public record CreateAiMessageRequest(
            UUID projectFileId,
            @NotNull AiMessageRole role,
            AiTaskMode taskMode,
            @NotBlank String content,
            Boolean isError,
            String tokenUsageJson
    ) {}

    public record AiMessageDto(
            UUID id,
            UUID conversationId,
            UUID projectFileId,
            AiMessageRole role,
            AiTaskMode taskMode,
            String content,
            boolean error,
            String tokenUsageJson,
            Instant createdAt
    ) {}
}
