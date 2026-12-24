package com.wecode.repository;

import com.wecode.domain.entity.Invitation;
import com.wecode.domain.enums.InvitationStatus;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface InvitationRepository extends JpaRepository<Invitation, UUID> {

    @Query("""
            SELECT i FROM Invitation i
            JOIN FETCH i.room r
            JOIN FETCH r.project p
            JOIN FETCH i.inviter inv
            WHERE i.inviteeUser.id = :userId OR LOWER(i.inviteeEmail) = LOWER(:email)
            ORDER BY i.createdAt DESC
            """)
    List<Invitation> findIncomingForUser(@Param("userId") UUID userId, @Param("email") String email);

    @Query("""
            SELECT i FROM Invitation i
            JOIN FETCH i.room r
            JOIN FETCH r.project p
            JOIN FETCH i.inviter inv
            WHERE i.inviter.id = :userId
            ORDER BY i.createdAt DESC
            """)
    List<Invitation> findSentByUser(@Param("userId") UUID userId);

    Optional<Invitation> findByRoomIdAndInviteeEmailIgnoreCaseAndStatus(
            UUID roomId, String inviteeEmail, InvitationStatus status);

    boolean existsByRoomIdAndInviteeEmailIgnoreCaseAndStatus(
            UUID roomId, String inviteeEmail, InvitationStatus status);
}
