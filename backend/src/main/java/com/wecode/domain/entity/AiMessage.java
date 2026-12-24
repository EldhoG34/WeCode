package com.wecode.domain.entity;

import com.wecode.domain.enums.AiMessageRole;
import com.wecode.domain.enums.AiTaskMode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "ai_messages")
public class AiMessage {

    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "conversation_id", nullable = false)
    private AiConversation conversation;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "project_file_id")
    private ProjectFile projectFile;

    @Enumerated(EnumType.STRING)
    @Column(name = "role", nullable = false, length = 16)
    private AiMessageRole role;

    @Enumerated(EnumType.STRING)
    @Column(name = "task_mode", nullable = false, length = 20)
    private AiTaskMode taskMode = AiTaskMode.CHAT;

    @Column(name = "content", nullable = false, columnDefinition = "text")
    private String content;

    @Column(name = "is_error", nullable = false)
    private boolean error = false;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "token_usage_json", columnDefinition = "jsonb")
    private String tokenUsageJson;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @PrePersist
    void onCreate() {
        if (id == null) {
            id = UUID.randomUUID();
        }
        if (createdAt == null) {
            createdAt = Instant.now();
        }
    }

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }

    public AiConversation getConversation() { return conversation; }
    public void setConversation(AiConversation conversation) { this.conversation = conversation; }

    public ProjectFile getProjectFile() { return projectFile; }
    public void setProjectFile(ProjectFile projectFile) { this.projectFile = projectFile; }

    public AiMessageRole getRole() { return role; }
    public void setRole(AiMessageRole role) { this.role = role; }

    public AiTaskMode getTaskMode() { return taskMode; }
    public void setTaskMode(AiTaskMode taskMode) { this.taskMode = taskMode; }

    public String getContent() { return content; }
    public void setContent(String content) { this.content = content; }

    public boolean isError() { return error; }
    public void setError(boolean error) { this.error = error; }

    public String getTokenUsageJson() { return tokenUsageJson; }
    public void setTokenUsageJson(String tokenUsageJson) { this.tokenUsageJson = tokenUsageJson; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}
