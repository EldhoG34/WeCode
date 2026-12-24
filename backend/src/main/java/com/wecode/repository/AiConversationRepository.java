package com.wecode.repository;

import com.wecode.domain.entity.AiConversation;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AiConversationRepository extends JpaRepository<AiConversation, UUID> {

    List<AiConversation> findByUserIdOrderByUpdatedAtDesc(UUID userId);

    List<AiConversation> findByUserIdAndRoomIdOrderByUpdatedAtDesc(UUID userId, UUID roomId);

    Optional<AiConversation> findByIdAndUserId(UUID id, UUID userId);
}
