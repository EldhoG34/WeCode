package com.wecode.domain.enums;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

public enum FileNodeType {
    FILE,
    FOLDER;

    @JsonValue
    public String toJson() {
        return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static FileNodeType fromJson(String value) {
        if (value == null || value.isBlank()) return null;
        return FileNodeType.valueOf(value.trim().toUpperCase(Locale.ROOT));
    }
}
