# WeCode Proposed Neon PostgreSQL Schema (Draft for Review)

This document proposes the PostgreSQL-compatible JPA entities, relationships, constraints, and draft Flyway migration for the existing Neon database:

- **Organization ID**: `org-steep-morning-18763971`
- **Project ID**: `rapid-fog-29654585`
- **Branch ID**: `br-lively-hall-bmknxm7q`

> **Status**: Draft only. No migration has been placed in `src/main/resources/db/migration/` and Flyway is disabled (`FLYWAY_ENABLED=false`) until the existing database schema is inspected and you approve the final SQL.

---

## Entity-Relationship Summary

1. **`users`** (1) → (N) **`projects`** (`owner_id`)
2. **`users`** (N) ↔ (N) **`projects`** via **`project_members`** (`role`: `OWNER`, `ADMIN`, `EDITOR`, `VIEWER`)
3. **`projects`** (1) → (N) **`project_files`** (hierarchical tree via self-referencing `parent_id`)
4. **`projects`** (1) → (N) **`collaboration_rooms`** (`project_id`)
5. **`users`** (N) ↔ (N) **`collaboration_rooms`** via **`room_members`** (`role`: `OWNER`, `ADMIN`, `EDITOR`, `VIEWER`)
6. **`collaboration_rooms`** (1) → (N) **`invitations`** (`room_id`, `inviter_id`, optional `invitee_user_id`, `invitee_email`)
7. **`users`** (1) → (N) **`notifications`** (optional links to `project_id`, `room_id`, `invitation_id`)
8. **`users`** (1) → (N) **`ai_conversations`** (optional links to `project_id`, `room_id`)
9. **`ai_conversations`** (1) → (N) **`ai_messages`** (ordered messages with optional `project_file_id` reference)

All primary keys use `UUID` (`gen_random_uuid()` via `pgcrypto`, or app-generated UUIDv4/UUIDv7 so no extension is required). All timestamps use `TIMESTAMPTZ` stored in UTC. Enumerated columns use `VARCHAR` + `CHECK` constraints instead of rigid PostgreSQL `ENUM` types so future Flyway migrations stay safe and additive.

---

## Table Specifications

### 1. `users`
- `id` `UUID PRIMARY KEY`
- `username` `VARCHAR(32) NOT NULL UNIQUE`
- `display_name` `VARCHAR(80) NOT NULL`
- `email` `VARCHAR(255) NOT NULL UNIQUE`
- `password_hash` `VARCHAR(255) NOT NULL` (BCrypt hash; never exposed via DTOs)
- `avatar_color` `VARCHAR(7) NOT NULL DEFAULT '#3B82F6'`
- `bio` `VARCHAR(280) NOT NULL DEFAULT ''`
- `is_active` `BOOLEAN NOT NULL DEFAULT TRUE`
- `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- `updated_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`

Indexes: unique on `LOWER(email)` and `LOWER(username)` to prevent case-variant duplicates.

### 2. `projects`
- `id` `UUID PRIMARY KEY`
- `owner_id` `UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT`
- `name` `VARCHAR(100) NOT NULL`
- `description` `VARCHAR(500) NOT NULL DEFAULT ''`
- `primary_language` `VARCHAR(32) NOT NULL DEFAULT 'typescript'`
- `visibility` `VARCHAR(16) NOT NULL DEFAULT 'PRIVATE'` (`CHECK (visibility IN ('PRIVATE', 'SHARED'))`)
- `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- `updated_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`

Indexes: `idx_projects_owner_id(owner_id)`, `idx_projects_updated_at(updated_at DESC)`.

### 3. `project_members`
- `id` `UUID PRIMARY KEY`
- `project_id` `UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE`
- `user_id` `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `role` `VARCHAR(16) NOT NULL` (`CHECK (role IN ('OWNER', 'ADMIN', 'EDITOR', 'VIEWER'))`)
- `joined_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`

Constraints: `UNIQUE (project_id, user_id)`.
Indexes: `idx_project_members_user_id(user_id)`.

### 4. `collaboration_rooms`
- `id` `UUID PRIMARY KEY`
- `project_id` `UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE`
- `owner_id` `UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT`
- `room_code` `VARCHAR(12) NOT NULL UNIQUE`
- `name` `VARCHAR(100) NOT NULL`
- `description` `VARCHAR(500) NOT NULL DEFAULT ''`
- `is_public_link_enabled` `BOOLEAN NOT NULL DEFAULT TRUE`
- `default_link_role` `VARCHAR(16) NOT NULL DEFAULT 'EDITOR'` (`CHECK (default_link_role IN ('EDITOR', 'VIEWER'))`)
- `yjs_state` `BYTEA NULL` (persisted binary Yjs CRDT snapshot for fast room restore)
- `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- `updated_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`

Indexes: `idx_rooms_project_id(project_id)`, `idx_rooms_owner_id(owner_id)`.

### 5. `room_members`
- `id` `UUID PRIMARY KEY`
- `room_id` `UUID NOT NULL REFERENCES collaboration_rooms(id) ON DELETE CASCADE`
- `user_id` `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `role` `VARCHAR(16) NOT NULL` (`CHECK (role IN ('OWNER', 'ADMIN', 'EDITOR', 'VIEWER'))`)
- `joined_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- `last_seen_at` `TIMESTAMPTZ NULL`

Constraints: `UNIQUE (room_id, user_id)`.
Indexes: `idx_room_members_user_id(user_id)`.

### 6. `project_files`
- `id` `UUID PRIMARY KEY`
- `project_id` `UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE`
- `parent_id` `UUID NULL REFERENCES project_files(id) ON DELETE CASCADE`
- `name` `VARCHAR(160) NOT NULL`
- `node_type` `VARCHAR(12) NOT NULL` (`CHECK (node_type IN ('FILE', 'FOLDER'))`)
- `language` `VARCHAR(32) NULL`
- `content` `TEXT NULL`
- `updated_by_user_id` `UUID NULL REFERENCES users(id) ON DELETE SET NULL`
- `version` `BIGINT NOT NULL DEFAULT 0` (optimistic locking via JPA `@Version`)
- `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- `updated_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`

Constraints:
- `UNIQUE (project_id, parent_id, name)` (plus a partial unique index for root items where `parent_id IS NULL`).
Indexes: `idx_project_files_project_parent(project_id, parent_id)`.

### 7. `invitations`
- `id` `UUID PRIMARY KEY`
- `room_id` `UUID NOT NULL REFERENCES collaboration_rooms(id) ON DELETE CASCADE`
- `inviter_id` `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `invitee_user_id` `UUID NULL REFERENCES users(id) ON DELETE SET NULL`
- `invitee_email` `VARCHAR(255) NOT NULL`
- `role` `VARCHAR(16) NOT NULL` (`CHECK (role IN ('ADMIN', 'EDITOR', 'VIEWER'))`)
- `status` `VARCHAR(16) NOT NULL DEFAULT 'PENDING'` (`CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED', 'EXPIRED'))`)
- `message` `VARCHAR(280) NOT NULL DEFAULT ''`
- `expires_at` `TIMESTAMPTZ NULL`
- `responded_at` `TIMESTAMPTZ NULL`
- `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`

Indexes:
- `idx_invitations_invitee_email(LOWER(invitee_email), status)`
- `idx_invitations_invitee_user(invitee_user_id, status)`
- `idx_invitations_room_id(room_id)`
- Partial unique index preventing duplicate pending invites per `(room_id, LOWER(invitee_email)) WHERE status = 'PENDING'`.

### 8. `notifications`
- `id` `UUID PRIMARY KEY`
- `user_id` `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `actor_id` `UUID NULL REFERENCES users(id) ON DELETE SET NULL`
- `topic` `VARCHAR(64) NOT NULL` (e.g. `room.invitations`, `chat.mentions`, `project.updates`)
- `category` `VARCHAR(24) NOT NULL` (`CHECK (category IN ('INVITATION', 'MENTION', 'ACTIVITY', 'EXECUTION', 'SYSTEM'))`)
- `title` `VARCHAR(160) NOT NULL`
- `body` `TEXT NOT NULL`
- `is_read` `BOOLEAN NOT NULL DEFAULT FALSE`
- `project_id` `UUID NULL REFERENCES projects(id) ON DELETE SET NULL`
- `room_id` `UUID NULL REFERENCES collaboration_rooms(id) ON DELETE SET NULL`
- `invitation_id` `UUID NULL REFERENCES invitations(id) ON DELETE SET NULL`
- `metadata_json` `JSONB NOT NULL DEFAULT '{}'::jsonb`
- `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`

Indexes:
- `idx_notifications_user_unread(user_id, is_read, created_at DESC)`
- `idx_notifications_invitation_id(invitation_id)`

### 9. `ai_conversations`
- `id` `UUID PRIMARY KEY`
- `user_id` `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `project_id` `UUID NULL REFERENCES projects(id) ON DELETE SET NULL`
- `room_id` `UUID NULL REFERENCES collaboration_rooms(id) ON DELETE SET NULL`
- `title` `VARCHAR(160) NOT NULL`
- `model` `VARCHAR(64) NOT NULL`
- `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- `updated_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`

Indexes: `idx_ai_conversations_user_updated(user_id, updated_at DESC)`, `idx_ai_conversations_room(room_id)`.

### 10. `ai_messages`
- `id` `UUID PRIMARY KEY`
- `conversation_id` `UUID NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE`
- `project_file_id` `UUID NULL REFERENCES project_files(id) ON DELETE SET NULL`
- `role` `VARCHAR(16) NOT NULL` (`CHECK (role IN ('USER', 'ASSISTANT', 'SYSTEM'))`)
- `task_mode` `VARCHAR(20) NOT NULL DEFAULT 'CHAT'` (`CHECK (task_mode IN ('CHAT', 'GENERATE', 'EXPLAIN', 'DEBUG', 'OPTIMIZE'))`)
- `content` `TEXT NOT NULL`
- `is_error` `BOOLEAN NOT NULL DEFAULT FALSE`
- `token_usage_json` `JSONB NULL`
- `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`

Indexes: `idx_ai_messages_conversation_created(conversation_id, created_at ASC)`.

---

## Draft Non-Destructive Flyway Migration (`V1__init_wecode_schema.sql` — NOT YET APPLIED)

> Uses `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` so existing tables/data are never overwritten or dropped. Check for table name collisions against the inspected Neon schema before placing this file in `backend/src/main/resources/db/migration/`.

```sql
CREATE TABLE IF NOT EXISTS users (
    id              UUID PRIMARY KEY,
    username        VARCHAR(32)  NOT NULL,
    display_name    VARCHAR(80)  NOT NULL,
    email           VARCHAR(255) NOT NULL,
    password_hash   VARCHAR(255) NOT NULL,
    avatar_color    VARCHAR(7)   NOT NULL DEFAULT '#3B82F6',
    bio             VARCHAR(280) NOT NULL DEFAULT '',
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower    ON users (LOWER(email));
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username_lower ON users (LOWER(username));

CREATE TABLE IF NOT EXISTS projects (
    id               UUID PRIMARY KEY,
    owner_id         UUID         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    name             VARCHAR(100) NOT NULL,
    description      VARCHAR(500) NOT NULL DEFAULT '',
    primary_language VARCHAR(32)  NOT NULL DEFAULT 'typescript',
    visibility       VARCHAR(16)  NOT NULL DEFAULT 'PRIVATE'
        CHECK (visibility IN ('PRIVATE', 'SHARED')),
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_projects_owner_id   ON projects (owner_id);
CREATE INDEX IF NOT EXISTS idx_projects_updated_at ON projects (updated_at DESC);

CREATE TABLE IF NOT EXISTS project_members (
    id         UUID PRIMARY KEY,
    project_id UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id    UUID        NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
    role       VARCHAR(16) NOT NULL CHECK (role IN ('OWNER', 'ADMIN', 'EDITOR', 'VIEWER')),
    joined_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_project_members_project_user UNIQUE (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_project_members_user_id ON project_members (user_id);

CREATE TABLE IF NOT EXISTS collaboration_rooms (
    id                     UUID PRIMARY KEY,
    project_id             UUID         NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    owner_id               UUID         NOT NULL REFERENCES users(id)    ON DELETE RESTRICT,
    room_code              VARCHAR(12)  NOT NULL UNIQUE,
    name                   VARCHAR(100) NOT NULL,
    description            VARCHAR(500) NOT NULL DEFAULT '',
    is_public_link_enabled BOOLEAN      NOT NULL DEFAULT TRUE,
    default_link_role      VARCHAR(16)  NOT NULL DEFAULT 'EDITOR'
        CHECK (default_link_role IN ('EDITOR', 'VIEWER')),
    yjs_state              BYTEA        NULL,
    created_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rooms_project_id ON collaboration_rooms (project_id);
CREATE INDEX IF NOT EXISTS idx_rooms_owner_id   ON collaboration_rooms (owner_id);

CREATE TABLE IF NOT EXISTS room_members (
    id           UUID PRIMARY KEY,
    room_id      UUID        NOT NULL REFERENCES collaboration_rooms(id) ON DELETE CASCADE,
    user_id      UUID        NOT NULL REFERENCES users(id)               ON DELETE CASCADE,
    role         VARCHAR(16) NOT NULL CHECK (role IN ('OWNER', 'ADMIN', 'EDITOR', 'VIEWER')),
    joined_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NULL,
    CONSTRAINT uq_room_members_room_user UNIQUE (room_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_room_members_user_id ON room_members (user_id);

CREATE TABLE IF NOT EXISTS project_files (
    id                 UUID PRIMARY KEY,
    project_id         UUID         NOT NULL REFERENCES projects(id)      ON DELETE CASCADE,
    parent_id          UUID         NULL     REFERENCES project_files(id) ON DELETE CASCADE,
    name               VARCHAR(160) NOT NULL,
    node_type          VARCHAR(12)  NOT NULL CHECK (node_type IN ('FILE', 'FOLDER')),
    language           VARCHAR(32)  NULL,
    content            TEXT         NULL,
    updated_by_user_id UUID         NULL     REFERENCES users(id)         ON DELETE SET NULL,
    version            BIGINT       NOT NULL DEFAULT 0,
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_project_files_root_name
    ON project_files (project_id, LOWER(name)) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_project_files_child_name
    ON project_files (project_id, parent_id, LOWER(name)) WHERE parent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_project_files_project_parent
    ON project_files (project_id, parent_id);

CREATE TABLE IF NOT EXISTS invitations (
    id              UUID PRIMARY KEY,
    room_id         UUID         NOT NULL REFERENCES collaboration_rooms(id) ON DELETE CASCADE,
    inviter_id      UUID         NOT NULL REFERENCES users(id)               ON DELETE CASCADE,
    invitee_user_id UUID         NULL     REFERENCES users(id)               ON DELETE SET NULL,
    invitee_email   VARCHAR(255) NOT NULL,
    role            VARCHAR(16)  NOT NULL CHECK (role IN ('ADMIN', 'EDITOR', 'VIEWER')),
    status          VARCHAR(16)  NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED', 'EXPIRED')),
    message         VARCHAR(280) NOT NULL DEFAULT '',
    expires_at      TIMESTAMPTZ  NULL,
    responded_at    TIMESTAMPTZ  NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_invitations_pending_room_email
    ON invitations (room_id, LOWER(invitee_email)) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_invitations_invitee_email ON invitations (LOWER(invitee_email), status);
CREATE INDEX IF NOT EXISTS idx_invitations_invitee_user  ON invitations (invitee_user_id, status);
CREATE INDEX IF NOT EXISTS idx_invitations_room_id       ON invitations (room_id);

CREATE TABLE IF NOT EXISTS notifications (
    id            UUID PRIMARY KEY,
    user_id       UUID         NOT NULL REFERENCES users(id)               ON DELETE CASCADE,
    actor_id      UUID         NULL     REFERENCES users(id)               ON DELETE SET NULL,
    topic         VARCHAR(64)  NOT NULL,
    category      VARCHAR(24)  NOT NULL
        CHECK (category IN ('INVITATION', 'MENTION', 'ACTIVITY', 'EXECUTION', 'SYSTEM')),
    title         VARCHAR(160) NOT NULL,
    body          TEXT         NOT NULL,
    is_read       BOOLEAN      NOT NULL DEFAULT FALSE,
    project_id    UUID         NULL     REFERENCES projects(id)            ON DELETE SET NULL,
    room_id       UUID         NULL     REFERENCES collaboration_rooms(id) ON DELETE SET NULL,
    invitation_id UUID         NULL     REFERENCES invitations(id)         ON DELETE SET NULL,
    metadata_json JSONB        NOT NULL DEFAULT '{}'::jsonb,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
    ON notifications (user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_invitation_id
    ON notifications (invitation_id);

CREATE TABLE IF NOT EXISTS ai_conversations (
    id         UUID PRIMARY KEY,
    user_id    UUID         NOT NULL REFERENCES users(id)               ON DELETE CASCADE,
    project_id UUID         NULL     REFERENCES projects(id)            ON DELETE SET NULL,
    room_id    UUID         NULL     REFERENCES collaboration_rooms(id) ON DELETE SET NULL,
    title      VARCHAR(160) NOT NULL,
    model      VARCHAR(64)  NOT NULL,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_conversations_user_updated
    ON ai_conversations (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_room
    ON ai_conversations (room_id);

CREATE TABLE IF NOT EXISTS ai_messages (
    id              UUID PRIMARY KEY,
    conversation_id UUID        NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
    project_file_id UUID        NULL     REFERENCES project_files(id)    ON DELETE SET NULL,
    role            VARCHAR(16) NOT NULL CHECK (role IN ('USER', 'ASSISTANT', 'SYSTEM')),
    task_mode       VARCHAR(20) NOT NULL DEFAULT 'CHAT'
        CHECK (task_mode IN ('CHAT', 'GENERATE', 'EXPLAIN', 'DEBUG', 'OPTIMIZE')),
    content         TEXT        NOT NULL,
    is_error        BOOLEAN     NOT NULL DEFAULT FALSE,
    token_usage_json JSONB      NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation_created
    ON ai_messages (conversation_id, created_at ASC);
```
