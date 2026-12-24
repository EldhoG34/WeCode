package com.wecode.domain.enums;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

public enum ProjectVisibility {
    PRIVATE,
    SHARED;

    @JsonValue
    public String toJson() {
        return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static ProjectVisibility fromJson(String value) {
        if (value == null || value.isBlank()) return null;
        return ProjectVisibility.valueOf(value.trim().toUpperCase(Locale.ROOT));
    }
}
