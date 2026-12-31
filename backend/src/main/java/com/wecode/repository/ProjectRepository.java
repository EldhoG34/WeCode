package com.wecode.repository;

import com.wecode.domain.entity.Project;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ProjectRepository extends JpaRepository<Project, UUID> {

    @Query("""
            SELECT DISTINCT p FROM Project p
            LEFT JOIN ProjectMember pm ON pm.project.id = p.id
            WHERE p.owner.id = :userId OR pm.user.id = :userId
            ORDER BY p.updatedAt DESC
            """)
    List<Project> findAccessibleByUserId(@Param("userId") UUID userId);

    List<Project> findByOwnerIdOrderByUpdatedAtDesc(UUID ownerId);

    @Query("""
            SELECT COUNT(p) > 0 FROM Project p
            WHERE p.owner.id = :ownerId
              AND LOWER(TRIM(p.name)) = LOWER(TRIM(:name))
              AND (:excludeId IS NULL OR p.id <> :excludeId)
            """)
    boolean existsByOwnerIdAndNameIgnoreCase(
            @Param("ownerId") UUID ownerId,
            @Param("name") String name,
            @Param("excludeId") UUID excludeId);
}
