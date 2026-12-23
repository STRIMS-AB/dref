package dev.dref;

import java.math.BigInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Canonical parser for DRef {@code ttl} expressions (specification §2.4):
 * {@code s} (1 s), {@code m} (60 s), {@code h} (3,600 s), {@code d} (86,400 s),
 * {@code M} (30 days = 2,592,000 s), {@code y} (365 days = 31,536,000 s).
 */
public final class DrefDuration {

    public static final Pattern PATTERN = Pattern.compile("^([1-9][0-9]*)([smhdMy])$");

    private DrefDuration() {}

    public static boolean isValid(String ttl) {
        return ttl != null && PATTERN.matcher(ttl.trim()).matches();
    }

    /** Parses {@code ttl} into seconds, throwing {@link IllegalArgumentException} if invalid. */
    public static long parseSeconds(String ttl) {
        if (ttl == null) {
            throw new IllegalArgumentException("TTL cannot be null.");
        }
        BigInteger seconds = seconds(ttl);
        if (seconds.bitLength() > 63) {
            throw new IllegalArgumentException("Invalid ttl '" + ttl + "': too long to count in seconds.");
        }
        return seconds.longValue();
    }

    /** As {@link #parseSeconds}, for a duration of any length. */
    static BigInteger seconds(String ttl) {
        Matcher m = PATTERN.matcher(ttl.trim());
        if (!m.matches()) {
            throw new IllegalArgumentException(
                "Invalid ttl '" + ttl + "': expected positive integer + unit (s, m, h, d, M, y).");
        }
        long unit = switch (m.group(2).charAt(0)) {
            case 's' -> 1L;
            case 'm' -> 60L;
            case 'h' -> 3_600L;
            case 'd' -> 86_400L;
            case 'M' -> 30L * 86_400L;
            case 'y' -> 365L * 86_400L;
            default -> throw new IllegalArgumentException("Unknown ttl unit: " + m.group(2));
        };
        return new BigInteger(m.group(1)).multiply(BigInteger.valueOf(unit));
    }

    /** Returns {@code parseSeconds(ttl)} or {@code null} when {@code ttl} is null/blank. */
    public static Long parseSecondsOrNull(String ttl) {
        if (ttl == null || ttl.isBlank()) return null;
        return parseSeconds(ttl);
    }
}
