package com.wecode.domain.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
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
@Table(name = "room_messages")
public class RoomMessage {

    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "room_id", nullable = false)
    private CollaborationRoom room;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private User user;

    @Column(name = "body", nullable = false, columnDefinition = "text")
    private String body;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "code_snippet_json", columnDefinition = "jsonb")
    private String codeSnippetJson;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "mentions_json", nullable = false, columnDefinition = "jsonb")
    private String mentionsJson = "[]";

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
        if (mentionsJson == null || mentionsJson.isBlank()) {
            mentionsJson = "[]";
        }
    }

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }

    public CollaborationRoom getRoom() { return room; }
    public void setRoom(CollaborationRoom room) { this.room = room; }

    public User getUser() { return user; }
    public void setUser(User user) { this.user = user; }

    public String getBody() { return body; }
    public void setBody(String body) { this.body = body; }

    public String getCodeSnippetJson() { return codeSnippetJson; }
    public void setCodeSnippetJson(String codeSnippetJson) { this.codeSnippetJson = codeSnippetJson; }

    public String getMentionsJson() { return mentionsJson; }
    public void setMentionsJson(String mentionsJson) { this.mentionsJson = mentionsJson; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}
