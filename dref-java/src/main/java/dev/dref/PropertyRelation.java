package dev.dref;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Optional navigation and semantic metadata on a {@code #Model} reference property (DRef 1.1.0).
 * Cardinality is derived from the property's {@code list} flag ({@code one} vs. {@code many}).
 */
public record PropertyRelation(
    String as,
    String description,
    String inverse,
    String inverseDescription
) {
    /** Valid navigation identifier: starts with a letter, up to 64 ASCII letters/digits/underscores. */
    public static final Pattern NAME_PATTERN = Pattern.compile("^[A-Za-z][A-Za-z0-9_]{0,63}$");

    private static final Pattern KEY_SUFFIX = Pattern.compile(
        "(?<=[a-z0-9])_?(?:ID|Id|No|Nr|Num|Number|Code|Key|Ref)(s?)$|_(?:id|no|nr|num|number|code|key|ref)(s?)$");

    public PropertyRelation {
        as = blankToNull(as);
        description = blankToNull(description);
        inverse = blankToNull(inverse);
        inverseDescription = blankToNull(inverseDescription);
    }

    public boolean isEmpty() {
        return as == null && description == null && inverse == null && inverseDescription == null;
    }

    /** True when {@code name} is a valid forward or inverse navigation field name (and not reserved {@code none}). */
    public static boolean isValidName(String name) {
        return name != null && !"none".equalsIgnoreCase(name) && NAME_PATTERN.matcher(name).matches();
    }

    /**
     * Derives a default forward navigation name from a reference property name by stripping a
     * common key suffix ({@code customerId -> customer}, {@code tagIds -> tags}, {@code tag_ids -> tags}),
     * or returns {@code null} when no suffix matches or the result would not be a valid distinct name.
     */
    public static String defaultAs(String propertyName) {
        if (propertyName == null || propertyName.isBlank()) return null;
        Matcher m = KEY_SUFFIX.matcher(propertyName);
        if (!m.find()) return null;
        String base = propertyName.substring(0, m.start());
        String plural = m.group(1) != null ? m.group(1) : (m.group(2) != null ? m.group(2) : "");
        String candidate = base + plural;
        if (candidate.equalsIgnoreCase(propertyName) || !isValidName(candidate)) return null;
        return candidate;
    }

    private static String blankToNull(String s) {
        if (s == null) return null;
        String t = s.trim();
        return t.isEmpty() ? null : t;
    }
}
