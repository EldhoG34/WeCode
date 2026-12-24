package com.wecode.domain.enums;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

public enum NotificationCategory {
    INVITATION,
    MENTION,
    ACTIVITY,
    EXECUTION,
    SYSTEM;

    @JsonValue
    public String toJson() {
        return name().toLowerCase(Locale.ROOT);
    }

    @JsonCreator
    public static NotificationCategory fromJson(String value) {
        if (value == null || value.isBlank()) return null;
        return NotificationCategory.valueOf(value.trim().toUpperCase(Locale.ROOT));
    }
}
