package com.wecode.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.wecode.domain.entity.User;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class JwtServiceTest {

    @Test
    void generatesAndParsesValidToken() {
        JwtService service = new JwtService("test-secret-key-that-is-at-least-32-characters-long", 60_000L);
        User user = new User();
        UUID id = UUID.randomUUID();
        user.setId(id);
        user.setEmail("dev@wecode.example");
        user.setUsername("devuser");

        String token = service.generateToken(user);
        Optional<UUID> extracted = service.extractUserId(token);

        assertTrue(extracted.isPresent());
        assertEquals(id, extracted.get());
    }

    @Test
    void rejectsMalformedOrTamperedToken() {
        JwtService service = new JwtService("test-secret-key-that-is-at-least-32-characters-long", 60_000L);
        assertTrue(service.extractUserId("not.a.valid.jwt").isEmpty());
    }
}
