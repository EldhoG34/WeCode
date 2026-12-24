-- WeCode V2 migration: room chat messages and event bus log (non-destructive).
-- Keeps V1 immutable and uses IF NOT EXISTS to protect existing data.

CREATE TABLE IF NOT EXISTS room_messages (
    id                 UUID PRIMARY KEY,
    room_id            UUID        NOT NULL REFERENCES collaboration_rooms(id) ON DELETE CASCADE,
    user_id            UUID        NOT NULL REFERENCES users(id)               ON DELETE CASCADE,
    body               TEXT        NOT NULL,
    code_snippet_json  JSONB       NULL,
    mentions_json      JSONB       NOT NULL DEFAULT '[]'::jsonb,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_room_messages_room_created
    ON room_messages (room_id, created_at ASC);

CREATE TABLE IF NOT EXISTS broker_events (
    id            UUID PRIMARY KEY,
    topic         VARCHAR(64)  NOT NULL
        CHECK (topic IN (
            'room.invitations',
            'project.updates',
            'collaboration.activity',
            'chat.mentions',
            'execution.completed',
            'system.events'
        )),
    partition_num INTEGER      NOT NULL DEFAULT 0,
    topic_offset  BIGINT       NOT NULL DEFAULT 0,
    event_key     VARCHAR(160) NOT NULL DEFAULT '',
    event_type    VARCHAR(80)  NOT NULL,
    actor_id      UUID         NULL REFERENCES users(id) ON DELETE SET NULL,
    actor_name    VARCHAR(100) NOT NULL DEFAULT 'System',
    summary       VARCHAR(500) NOT NULL,
    room_id       UUID         NULL REFERENCES collaboration_rooms(id) ON DELETE SET NULL,
    project_id    UUID         NULL REFERENCES projects(id)            ON DELETE SET NULL,
    payload_json  JSONB        NOT NULL DEFAULT '{}'::jsonb,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_broker_events_created_at
    ON broker_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_broker_events_topic_offset
    ON broker_events (topic, topic_offset DESC);
