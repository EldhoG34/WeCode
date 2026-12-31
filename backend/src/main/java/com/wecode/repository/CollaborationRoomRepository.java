package com.wecode.repository;

import com.wecode.domain.entity.CollaborationRoom;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CollaborationRoomRepository extends JpaRepository<CollaborationRoom, UUID> {

    Optional<CollaborationRoom> findByRoomCodeIgnoreCase(String roomCode);

    boolean existsByRoomCodeIgnoreCase(String roomCode);

    List<CollaborationRoom> findByProjectId(UUID projectId);

    long countByProjectId(UUID projectId);

    @Query("""
            SELECT DISTINCT r FROM CollaborationRoom r
            LEFT JOIN RoomMember rm ON rm.room.id = r.id
            WHERE r.owner.id = :userId OR rm.user.id = :userId
            ORDER BY r.updatedAt DESC
            """)
    List<CollaborationRoom> findAccessibleByUserId(@Param("userId") UUID userId);

    @Query("""
            SELECT COUNT(r) > 0 FROM CollaborationRoom r
            WHERE r.project.id = :projectId
              AND LOWER(TRIM(r.name)) = LOWER(TRIM(:name))
              AND (:excludeId IS NULL OR r.id <> :excludeId)
            """)
    boolean existsByProjectIdAndNameIgnoreCase(
            @Param("projectId") UUID projectId,
            @Param("name") String name,
            @Param("excludeId") UUID excludeId);
}
