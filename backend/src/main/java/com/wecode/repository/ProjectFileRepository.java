package com.wecode.repository;

import com.wecode.domain.entity.ProjectFile;
import com.wecode.domain.enums.FileNodeType;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ProjectFileRepository extends JpaRepository<ProjectFile, UUID> {

    List<ProjectFile> findByProjectIdOrderByNodeTypeDescNameAsc(UUID projectId);

    long countByProjectIdAndNodeType(UUID projectId, FileNodeType nodeType);

    @Query("""
            SELECT COUNT(f) > 0 FROM ProjectFile f
            WHERE f.project.id = :projectId
              AND LOWER(f.name) = LOWER(:name)
              AND ((:parentId IS NULL AND f.parent IS NULL) OR f.parent.id = :parentId)
              AND (:excludeId IS NULL OR f.id <> :excludeId)
            """)
    boolean existsSiblingWithName(
            @Param("projectId") UUID projectId,
            @Param("parentId") UUID parentId,
            @Param("name") String name,
            @Param("excludeId") UUID excludeId);
}
