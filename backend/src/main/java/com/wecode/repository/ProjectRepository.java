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
}
