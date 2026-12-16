package dev.dref;

/**
 * Data sensitivity classification for a property or domain field type (DRef 1.1.0).
 * Ordered from least to most sensitive for compatibility checks.
 */
public enum Sensitivity {
    PUBLIC("public", 0),
    INTERNAL("internal", 1),
    PERSONAL("personal", 2),
    SECRET("secret", 3);

    private final String value;
    private final int level;

    Sensitivity(String value, int level) {
        this.value = value;
        this.level = level;
    }

    public String getValue() {
        return value;
    }

    public int level() {
        return level;
    }

    public boolean isStricterThan(Sensitivity other) {
        return other != null && this.level > other.level;
    }

    public static Sensitivity fromString(String val) {
        if (val == null || val.isBlank()) return null;
        for (Sensitivity s : values()) {
            if (s.value.equalsIgnoreCase(val.trim()) || s.name().equalsIgnoreCase(val.trim())) {
                return s;
            }
        }
        throw new IllegalArgumentException(
            "Unknown sensitivity '" + val + "' (expected public, internal, personal or secret).");
    }
}
