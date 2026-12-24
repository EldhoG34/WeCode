package com.wecode.domain.enums;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

public enum InvitationStatus {
    PENDING,
    ACCEPTED,
    DECLINED,
    REVOKED,
    EXPIRED;

    @JsonValue
    public String toJson() {
        return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static InvitationStatus fromJson(String value) {
        if (value == null || value.isBlank()) return null;
        return InvitationStatus.valueOf(value.trim().toUpperCase(Locale.ROOT));
    }
}
