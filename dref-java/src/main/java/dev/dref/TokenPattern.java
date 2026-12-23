package dev.dref;

import java.time.DateTimeException;
import java.time.LocalDateTime;
import java.time.temporal.ChronoField;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Reads and writes a date or a time in a dref token pattern ({@code YYYY MM DD HH mm ss},
 * specification §5.1). A token stands once at most and is exactly its digits; any other character
 * stands for itself.
 */
final class TokenPattern {

    private record Token(String text, ChronoField field) {}

    private static final List<Token> TOKENS = List.of(
            new Token("YYYY", ChronoField.YEAR),
            new Token("MM", ChronoField.MONTH_OF_YEAR),
            new Token("DD", ChronoField.DAY_OF_MONTH),
            new Token("HH", ChronoField.HOUR_OF_DAY),
            new Token("mm", ChronoField.MINUTE_OF_HOUR),
            new Token("ss", ChronoField.SECOND_OF_MINUTE));

    /** The fraction of a second a value in the ISO form of a {@code DateTime} may carry. */
    private static final Pattern FRACTION = Pattern.compile("(.{19})\\.([0-9]{1,9})Z");

    private TokenPattern() {}

    /**
     * The date and time a text says, or {@code null} when it is not in the pattern or names a day
     * or a time that does not exist. A part the pattern does not have is the first there is: the
     * year 1970, January, the 1st, midnight.
     */
    static LocalDateTime read(String pattern, String text) {
        if (pattern.equals(Formats.ISO.dateTime())) {
            Matcher precise = FRACTION.matcher(text);
            if (precise.matches()) {
                LocalDateTime read = read(pattern, precise.group(1) + "Z");
                String digits = precise.group(2);
                return read == null ? null : read.withNano(Integer.parseInt(digits + "0".repeat(9 - digits.length())));
            }
        }
        Map<ChronoField, Integer> parts = new HashMap<>();
        int at = 0;
        for (int i = 0; i < pattern.length(); ) {
            Token token = tokenAt(pattern, i);
            int length = token == null ? 1 : token.text().length();
            if (at + length > text.length()) return null;
            if (token == null) {
                if (text.charAt(at) != pattern.charAt(i)) return null;
            } else {
                Integer digits = digits(text, at, at + length);
                if (digits == null || parts.put(token.field(), digits) != null) return null;
            }
            i += length;
            at += length;
        }
        if (at != text.length()) return null;
        try {
            return LocalDateTime.of(
                    parts.getOrDefault(ChronoField.YEAR, 1970),
                    parts.getOrDefault(ChronoField.MONTH_OF_YEAR, 1),
                    parts.getOrDefault(ChronoField.DAY_OF_MONTH, 1),
                    parts.getOrDefault(ChronoField.HOUR_OF_DAY, 0),
                    parts.getOrDefault(ChronoField.MINUTE_OF_HOUR, 0),
                    parts.getOrDefault(ChronoField.SECOND_OF_MINUTE, 0));
        } catch (DateTimeException e) {
            return null;
        }
    }

    /**
     * Writes a date and time of a year from 0 to 9999. A fraction of a second is written where {@link #read} reads
     * one, and left out elsewhere.
     */
    static String write(String pattern, LocalDateTime value) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < pattern.length(); ) {
            Token token = tokenAt(pattern, i);
            if (token == null) {
                out.append(pattern.charAt(i++));
                continue;
            }
            String digits = String.valueOf(value.get(token.field()));
            out.append("0".repeat(token.text().length() - digits.length())).append(digits);
            i += token.text().length();
        }
        if (value.getNano() > 0 && pattern.equals(Formats.ISO.dateTime())) {
            // Three, six or nine digits, as Java writes an Instant.
            String fraction = String.valueOf(1_000_000_000 + value.getNano()).substring(1);
            while (fraction.endsWith("000")) fraction = fraction.substring(0, fraction.length() - 3);
            out.insert(out.length() - 1, "." + fraction);
        }
        return out.toString();
    }

    /** Whether a pattern has a token for a part of the day. */
    static boolean hasTime(String pattern) {
        for (int i = 0; i < pattern.length(); ) {
            Token token = tokenAt(pattern, i);
            if (token != null && token.field().isTimeBased()) return true;
            i += token == null ? 1 : token.text().length();
        }
        return false;
    }

    private static Token tokenAt(String pattern, int index) {
        for (Token token : TOKENS) {
            if (pattern.startsWith(token.text(), index)) return token;
        }
        return null;
    }

    private static Integer digits(String text, int start, int end) {
        int out = 0;
        for (int i = start; i < end; i++) {
            char c = text.charAt(i);
            if (c < '0' || c > '9') return null;
            out = out * 10 + (c - '0');
        }
        return out;
    }
}
