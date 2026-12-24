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

## 2. Inspect the Existing Schema (Read-Only)

Run once with the read-only inspector enabled (executes `SELECT` queries against `information_schema` only):

```bash
SCHEMA_INSPECT_ON_STARTUP=true FLYWAY_ENABLED=false mvn spring-boot:run
```

## 3. Review & Approve Proposed Schema

Review `backend/PROPOSED_SCHEMA.md` and compare every table name/column against the inspection output from Step 2. Only once approved:

1. Save the finalized migration SQL to `backend/src/main/resources/db/migration/V1__init_wecode_schema.sql`.
2. Add the matching JPA entities and Spring Data repositories.
3. Run with `FLYWAY_ENABLED=true`.
