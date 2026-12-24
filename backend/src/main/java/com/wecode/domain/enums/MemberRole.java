package com.wecode.domain.enums;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

public enum MemberRole {
    OWNER,
    ADMIN,
    EDITOR,
    VIEWER;

    public boolean canEdit() {
        return this == OWNER || this == ADMIN || this == EDITOR;
    }

    public boolean canManage() {
        return this == OWNER || this == ADMIN;
    }

    @JsonValue
    public String toJson() {
        return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static MemberRole fromJson(String value) {
        if (value == null || value.isBlank()) return null;
        return MemberRole.valueOf(value.trim().toUpperCase(Locale.ROOT));
    }
}
