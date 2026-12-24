package com.wecode.config;

import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.CommandLineRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Strictly read-only schema inspector for the existing Neon PostgreSQL database.
 * Runs SELECT queries against information_schema and pg_catalog only when
 * SCHEMA_INSPECT_ON_STARTUP=true. Performs zero DDL or DML operations.
 */
@Component
@ConditionalOnProperty(name = "wecode.schema-inspector.enabled", havingValue = "true")
public class DatabaseSchemaInspector implements CommandLineRunner {

    private static final Logger log = LoggerFactory.getLogger(DatabaseSchemaInspector.class);

    private final JdbcTemplate jdbcTemplate;
    private final String schema;

    public DatabaseSchemaInspector(
            JdbcTemplate jdbcTemplate,
            @Value("${wecode.schema-inspector.schema:public}") String schema) {
        this.jdbcTemplate = jdbcTemplate;
        this.schema = schema;
    }

    @Override
    public void run(String... args) {
        log.info("=== Read-Only Neon Schema Inspection (schema: {}) ===", schema);

        List<Map<String, Object>> tables = jdbcTemplate.queryForList(
                """
                SELECT table_name, table_type
                FROM information_schema.tables
                WHERE table_schema = ?
                ORDER BY table_name
                """,
                schema);

        if (tables.isEmpty()) {
            log.info("No tables or views found in schema '{}'.", schema);
            return;
        }

        for (Map<String, Object> table : tables) {
            String tableName = String.valueOf(table.get("table_name"));
            String tableType = String.valueOf(table.get("table_type"));
            log.info("Table/View: {} ({})", tableName, tableType);

            List<Map<String, Object>> columns = jdbcTemplate.queryForList(
                    """
                    SELECT column_name, data_type, is_nullable, column_default
                    FROM information_schema.columns
                    WHERE table_schema = ? AND table_name = ?
                    ORDER BY ordinal_position
                    """,
                    schema,
                    tableName);

            for (Map<String, Object> col : columns) {
                log.info("  - {} : {} (nullable={}, default={})",
                        col.get("column_name"),
                        col.get("data_type"),
                        col.get("is_nullable"),
                        col.get("column_default"));
            }
        }

        List<Map<String, Object>> foreignKeys = jdbcTemplate.queryForList(
                """
                SELECT
                    tc.table_name,
                    kcu.column_name,
                    ccu.table_name AS foreign_table_name,
                    ccu.column_name AS foreign_column_name,
                    tc.constraint_name
                FROM information_schema.table_constraints AS tc
                JOIN information_schema.key_column_usage AS kcu
                  ON tc.constraint_name = kcu.constraint_name
                 AND tc.table_schema = kcu.table_schema
                JOIN information_schema.constraint_column_usage AS ccu
                  ON ccu.constraint_name = tc.constraint_name
                 AND ccu.table_schema = tc.table_schema
                WHERE tc.constraint_type = 'FOREIGN KEY'
                  AND tc.table_schema = ?
                ORDER BY tc.table_name, kcu.column_name
                """,
                schema);

        log.info("Foreign Keys ({}):", foreignKeys.size());
        for (Map<String, Object> fk : foreignKeys) {
            log.info("  - {}.{} -> {}.{} ({})",
                    fk.get("table_name"),
                    fk.get("column_name"),
                    fk.get("foreign_table_name"),
                    fk.get("foreign_column_name"),
                    fk.get("constraint_name"));
        }

        Boolean hasFlyway = jdbcTemplate.queryForObject(
                """
                SELECT EXISTS (
                    SELECT 1 FROM information_schema.tables
                    WHERE table_schema = ? AND table_name = 'flyway_schema_history'
                )
                """,
                Boolean.class,
                schema);

        if (Boolean.TRUE.equals(hasFlyway)) {
            List<Map<String, Object>> history = jdbcTemplate.queryForList(
                    """
                    SELECT installed_rank, version, description, success, installed_on
                    FROM flyway_schema_history
                    ORDER BY installed_rank
                    """);
            log.info("Flyway history entries: {}", history.size());
            for (Map<String, Object> row : history) {
                log.info("  - rank={} version={} desc='{}' success={} at={}",
                        row.get("installed_rank"),
                        row.get("version"),
                        row.get("description"),
                        row.get("success"),
                        row.get("installed_on"));
            }
        } else {
            log.info("No flyway_schema_history table present yet.");
        }

        log.info("=== End of Read-Only Schema Inspection ===");
    }
}
