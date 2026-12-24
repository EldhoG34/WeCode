package com.wecode.domain.enums;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

public enum AiMessageRole {
    USER,
    ASSISTANT,
    SYSTEM;

    @JsonValue
    public String toJson() {
        return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static AiMessageRole fromJson(String value) {
        if (value == null || value.isBlank()) return null;
        return AiMessageRole.valueOf(value.trim().toUpperCase(Locale.ROOT));
    }
}
