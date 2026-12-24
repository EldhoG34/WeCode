package com.wecode.repository;

import com.wecode.domain.entity.RoomMessage;
import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface RoomMessageRepository extends JpaRepository<RoomMessage, UUID> {

    @Query("""
            SELECT m FROM RoomMessage m
            JOIN FETCH m.user
            WHERE m.room.id = :roomId
            ORDER BY m.createdAt ASC
            """)
    List<RoomMessage> findByRoomIdWithUser(@Param("roomId") UUID roomId, Pageable pageable);
}
