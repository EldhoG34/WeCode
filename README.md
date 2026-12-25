# WeCode

WeCode is a real-time collaborative coding platform organized into two standalone folders:

- **`frontend/`**: React 19, TypeScript, Vite, Tailwind CSS, Monaco Editor, Yjs.
- **`backend/`**: Java 21, Spring Boot 3.4, Spring Web/WebSocket, Spring Security (JWT + BCrypt), Spring Data JPA / Hibernate, Flyway, Neon PostgreSQL.

## Running the Frontend Alone (Connected to Render)

The frontend is configured to connect to your Render backend (`https://wecode-1-wcpt.onrender.com`) and WebSocket (`wss://wecode-1-wcpt.onrender.com/ws`) by default:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000` (port `3000` and `5173` are pre-allowed by the backend CORS & WebSocket configuration).

To point the frontend at a **local** Spring Boot server instead, create `frontend/.env`:

```env
VITE_API_BASE_URL=http://localhost:8080
```

You can also run `npm run dev`, `npm run build`, or `npm run lint` from the repo root—the root `package.json` forwards them directly to `frontend/`.

## Running / Deploying the Spring Boot Backend (`backend/`)

Set these environment variables on Render (or in `backend/.env` locally):

- `NEON_JDBC_URL` (pooled JDBC URL with `sslmode=require`)
- `NEON_DIRECT_JDBC_URL` (direct non-pooled URL for Flyway migrations)
- `NEON_DB_USER` and `NEON_DB_PASSWORD` (rotate any password previously shared in chat)
- `JWT_SECRET` (32+ random characters)
- `GEMINI_API_KEY` (required for `/api/ai/stream`)
- `FRONTEND_ALLOWED_ORIGINS` (defaults to `http://localhost:3000`, `http://127.0.0.1:3000`, `http://localhost:5173`, `http://127.0.0.1:5173`, `https://wecode-1-wcpt.onrender.com` — add your deployed frontend origin later)
- `FLYWAY_ENABLED` (keep `false` until you inspect the schema with `SCHEMA_INSPECT_ON_STARTUP=true`, then set `true`)
- `WECODE_EXECUTION_ENABLED` (keep `false` unless running inside an isolated container)

`backend/Dockerfile` is included for container deployments on Render, with `/api/health` ready as the health check path.
