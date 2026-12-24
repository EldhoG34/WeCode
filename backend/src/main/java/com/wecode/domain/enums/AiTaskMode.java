package com.wecode.domain.enums;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

public enum AiTaskMode {
    CHAT,
    GENERATE,
    EXPLAIN,
    DEBUG,
    OPTIMIZE;

    @JsonValue
    public String toJson() {
        return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static AiTaskMode fromJson(String value) {
        if (value == null || value.isBlank()) return null;
        return AiTaskMode.valueOf(value.trim().toUpperCase(Locale.ROOT));
    }
}
