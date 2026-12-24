# WeCode

WeCode is a real-time collaborative coding platform built with **React + TypeScript + Vite + Monaco Editor + Yjs** on the frontend and a **Java 21 / Spring Boot 3.4 + Neon PostgreSQL + Flyway + WebSocket** backend under `backend/`.

## Run Frontend + Spring Boot Backend (Neon PostgreSQL)

1. **Configure environment variables** in `backend/.env` (copy from `backend/.env.example`):
   - `NEON_JDBC_URL` (pooled JDBC URL with `sslmode=require`)
   - `NEON_DIRECT_JDBC_URL` (direct non-pooled URL for Flyway migrations)
   - `NEON_DB_USER` and `NEON_DB_PASSWORD` (rotate any password previously shared in chat)
   - `JWT_SECRET` (32+ random characters)
   - `GEMINI_API_KEY` (required for `/api/ai/stream`)
   - Keep `WECODE_EXECUTION_ENABLED=false` unless running inside an isolated container.

2. **Inspect your existing Neon schema (read-only first):**
   ```bash
   cd backend
   SCHEMA_INSPECT_ON_STARTUP=true FLYWAY_ENABLED=false mvn spring-boot:run
   ```

3. **Run migrations & start Spring Boot on port 8080:**
   After confirming the schema output matches `backend/PROPOSED_SCHEMA.md` and `V1`/`V2` migrations:
   ```bash
   cd backend
   FLYWAY_ENABLED=true mvn spring-boot:run
   ```

4. **Start the React frontend connected to Spring Boot (port 3000):**
   ```bash
   VITE_PROXY_TARGET=http://localhost:8080 npm run dev:frontend
   ```
   Alternatively, deploy the frontend separately and set `VITE_API_BASE_URL` (and optionally `VITE_WS_URL`) to point directly at your Spring Boot server URL.

## Run Built-In Node Preview (No Database Required)

For quick local UI preview without PostgreSQL or Java:
```bash
npm install
npm run dev
```
This serves both the React app and a lightweight Node/Express API + WebSocket server backed by `.wecode-data/store.json`.
