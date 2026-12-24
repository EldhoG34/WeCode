package com.wecode.repository;

import com.wecode.domain.entity.BrokerEvent;
import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface BrokerEventRepository extends JpaRepository<BrokerEvent, UUID> {

    List<BrokerEvent> findAllByOrderByCreatedAtDesc(Pageable pageable);

    @Query("SELECT COALESCE(MAX(e.topicOffset), 0) FROM BrokerEvent e WHERE e.topic = :topic")
    long findMaxOffsetByTopic(@Param("topic") String topic);

    @Query("""
            SELECT e FROM BrokerEvent e
            WHERE e.actorId = :userId
               OR e.projectId IN :projectIds
               OR e.roomId IN :roomIds
               OR e.topic = 'system.events'
            ORDER BY e.createdAt DESC
            """)
    List<BrokerEvent> findVisibleEvents(
            @Param("userId") UUID userId,
            @Param("projectIds") List<UUID> projectIds,
            @Param("roomIds") List<UUID> roomIds,
            Pageable pageable);
}
