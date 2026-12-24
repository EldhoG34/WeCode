package com.wecode.security;

import java.util.UUID;

public record AuthenticatedUser(
        UUID id,
        String email,
        String username,
        String displayName
) {}
