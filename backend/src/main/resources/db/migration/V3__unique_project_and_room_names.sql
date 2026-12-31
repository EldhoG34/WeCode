-- WeCode V3 migration: enforce case-insensitive unique names (after trim)
-- per owner for projects and per project for collaboration rooms.
--
-- If your existing database already contains duplicate names, run these
-- read-only checks first and rename duplicates before enabling Flyway:
--   SELECT owner_id, LOWER(BTRIM(name)), COUNT(*)
--     FROM projects GROUP BY 1, 2 HAVING COUNT(*) > 1;
--   SELECT project_id, LOWER(BTRIM(name)), COUNT(*)
--     FROM collaboration_rooms GROUP BY 1, 2 HAVING COUNT(*) > 1;

UPDATE projects
   SET name = BTRIM(name)
 WHERE name <> BTRIM(name);

UPDATE collaboration_rooms
   SET name = BTRIM(name)
 WHERE name <> BTRIM(name);

CREATE UNIQUE INDEX IF NOT EXISTS uq_projects_owner_name_lower
    ON projects (owner_id, LOWER(BTRIM(name)));

CREATE UNIQUE INDEX IF NOT EXISTS uq_rooms_project_name_lower
    ON collaboration_rooms (project_id, LOWER(BTRIM(name)));
