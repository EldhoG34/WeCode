# WeCode Spring Boot Backend (Neon PostgreSQL)

Modular Java 21 / Spring Boot 3.4 backend scaffold pre-configured for the existing Neon PostgreSQL database:

- **Organization ID**: `org-steep-morning-18763971`
- **Project ID**: `rapid-fog-29654585`
- **Branch ID**: `br-lively-hall-bmknxm7q`

## Safety Defaults

- `spring.jpa.hibernate.ddl-auto=validate` (Hibernate will never create, alter, or drop tables.)
- `spring.flyway.enabled=false` by default until you inspect the existing schema and approve the migration SQL.
- `spring.flyway.clean-disabled=true` and `baseline-on-migrate=true` to protect existing tables and data.
- Zero hardcoded credentials; all database settings read from environment variables.

## 1. Set Environment Variables

Copy `backend/.env.example` and populate it with your Neon branch connection details (`sslmode=require`):

- `NEON_JDBC_URL`: pooled or direct JDBC URL (`jdbc:postgresql://<host>/<dbname>?sslmode=require`)
- `NEON_DIRECT_JDBC_URL`: direct (non-pooler) JDBC URL recommended for Flyway DDL advisory locks
- `NEON_DB_USER`: database role username
- `NEON_DB_PASSWORD`: database role password
- `JWT_SECRET`: random signing key (32+ characters)
- `GEMINI_API_KEY`: required for `POST /api/ai/stream`
- `FRONTEND_ALLOWED_ORIGINS`: comma-separated origins for CORS and `/ws` (defaults include `http://localhost:3000`, `http://localhost:5173`, and `https://wecode-1-wcpt.onrender.com`; add your deployed frontend URL later)

## 2. Inspect the Existing Schema (Read-Only)

Run once with the read-only inspector enabled (executes `SELECT` queries against `information_schema` only):

```bash
SCHEMA_INSPECT_ON_STARTUP=true FLYWAY_ENABLED=false mvn spring-boot:run
```

## 3. Apply Migrations Once Approved

`V1__init_wecode_schema.sql`, all 10 JPA entities, repositories, services, JWT security, and REST controllers are generated. After verifying the read-only inspection output from Step 2 against `backend/PROPOSED_SCHEMA.md`, start with Flyway enabled:

```bash
FLYWAY_ENABLED=true mvn spring-boot:run
```

## REST API & WebSocket Endpoints

- **Health**: `GET /api/health` (public)
- **WebSocket**: `/ws` (auth frame `{ "type": "auth", "token": "<jwt>" }`; supports `room:join`, `room:leave`, `yjs:update`, `cursor:update`, `ping`, plus server pushes `yjs:sync`, `presence:state`, `chat:message`, `fs:change`, `room:members`, `notification:new`)
- **Auth & Users**: `POST /api/auth/register` (public), `POST /api/auth/login` (public), `GET /api/auth/me`, `PATCH /api/auth/profile`, `GET /api/auth/users?q=`
- **Projects & Files**: `GET /api/projects`, `POST /api/projects`, `GET/PATCH/DELETE /api/projects/{projectId}`, `POST /api/projects/{projectId}/nodes`, `PATCH/DELETE /api/projects/{projectId}/nodes/{nodeId}`
- **Rooms, Save, Chat & Members**: `GET /api/rooms`, `POST /api/rooms`, `GET/PATCH/DELETE /api/rooms/{roomId}`, `POST /api/rooms/join-by-code`, `POST /api/rooms/{roomId}/save`, `POST /api/rooms/{roomId}/yjs-state`, `GET/POST /api/rooms/{roomId}/messages`, `POST /api/rooms/{roomId}/invite`, `PATCH/DELETE /api/rooms/{roomId}/members/{targetUserId}`
- **Invitations & Notifications**: `GET /api/invitations`, `POST /api/invitations/{invitationId}/respond`, `GET /api/notifications`, `POST /api/notifications/read-all`, `PATCH /api/notifications/{notificationId}/read`, `DELETE /api/notifications/{notificationId}`
- **Events**: `GET /api/events` (scoped DB-backed event log + topic offsets; Flyway `V2`)
- **AI Assistant**: `POST /api/ai/stream` (SSE streaming via Gemini API using `GEMINI_API_KEY`), `GET/POST /api/ai/conversations`, `GET/POST /api/ai/conversations/{conversationId}/messages`, `DELETE /api/ai/conversations/{conversationId}`
- **Code Execution**: `POST /api/execute` (HTML/Markdown previews & JSON validation; runtime execution disabled unless `WECODE_EXECUTION_ENABLED=true`)

