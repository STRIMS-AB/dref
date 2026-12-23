package dev.dref;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;

/**
 * Lexical format conventions for the {@code Date}, {@code Time} and
 * {@code DateTime} field types — the {@code defaults.formats} of a DRef
 * domain document. Each slot is either a dref token pattern (YYYY MM DD HH
 * mm ss), the named form {@code iso8601} (that value kind's ISO-8601
 * representation), or the named epoch forms {@code epoch} (Unix seconds) and
 * {@code epochMillis} (Unix milliseconds), whose values are whole numbers
 * rather than strings. The names are read exactly as they are written here:
 * {@code Epoch} is a token pattern without a token.
 *
 * <p>A value in the ISO form of a {@code DateTime}, {@code YYYY-MM-DDTHH:mm:ssZ}, may
 * carry a fraction of a second after its seconds, one to nine digits
 * ({@code 2026-09-08T10:00:00.250Z}). A {@code Date} and a {@code Time} take none.
 */
public record Formats(String date, String time, String dateTime) {

    /** Named ISO-8601 form: resolves to the ISO pattern of each value kind. */
    public static final String ISO_8601 = "iso8601";
    /** Named epoch form: values are whole numbers of Unix seconds. */
    public static final String EPOCH = "epoch";
    /** Named epoch form: values are whole numbers of Unix milliseconds. */
    public static final String EPOCH_MILLIS = "epochMillis";

    public static final Formats ISO = new Formats("YYYY-MM-DD", "HH:mm:ss", "YYYY-MM-DDTHH:mm:ssZ");

    /** The declared format for the type, or the ISO token pattern when absent. */
    public String forType(FieldType type) {
        return switch (type) {
            case DATE -> Values.isBlank(date) ? ISO.date : date;
            case TIME -> Values.isBlank(time) ? ISO.time : time;
            default -> Values.isBlank(dateTime) ? ISO.dateTime : dateTime;
        };
    }

    /**
     * The format to emit for a mapped/produced value of the given field type:
     * a concrete dref token pattern (with {@link #ISO_8601} resolved to the
     * type's ISO pattern) or one of the epoch names. The mapper uses this to
     * know whether a temporal result is a formatted string or an epoch number.
     */
    public String outputSpec(FieldType type) {
        String raw = forType(type);
        return raw.equals(ISO_8601) ? ISO.forType(type) : raw;
    }

    /**
     * The dref token pattern used to parse/format {@code String} temporal values
     * of the given field type, or {@code null} when the type's format is an epoch
     * form (no lexical string representation).
     */
    public String stringPattern(FieldType type) {
        String spec = outputSpec(type);
        return isEpochNamed(spec) ? null : spec;
    }

    public static boolean isEpochNamed(String declared) {
        return EPOCH.equals(declared) || EPOCH_MILLIS.equals(declared);
    }

    public static boolean isEpochMillisNamed(String declared) {
        return EPOCH_MILLIS.equals(declared);
    }

    public static String epochUnit(String declared) {
        return isEpochMillisNamed(declared) ? "milliseconds" : "seconds";
    }

    public static boolean isWholeNumber(Number value) {
        return value != null && Values.isWhole(value);
    }

    /**
     * Whether the given value is lexically parseable as the domain's format for the
     * given temporal field type. Used to validate Date/DateTime/Time string values
     * against the domain document's {@code defaults.formats}. Epoch formats have no
     * string form, so they never match here.
     */
    public boolean matches(FieldType type, String value) {
        String pattern = stringPattern(type);
        return value != null && pattern != null && TokenPattern.read(pattern, value) != null;
    }

    /**
     * Parses the value as the domain's format for the given temporal field type.
     * Returns a {@link LocalDate}, a {@link LocalTime} or, for a {@code DateTime}, a
     * {@link LocalDateTime}, which is a {@link LocalDate} when the format has no token for the
     * time of day. Only valid for non-epoch formats. A fraction of a second on a
     * {@code DateTime} in the ISO form is read into the result. A part the format does not
     * have is the first there is: {@code MM/YYYY} gives the first day of the month.
     *
     * @throws DateTimeParseException when the value is not in the format
     */
    public Object parse(FieldType type, String value) {
        String pattern = stringPattern(type);
        if (pattern == null) {
            throw new IllegalArgumentException("The format '" + forType(type) + "' holds a number, not a text to parse.");
        }
        LocalDateTime read = TokenPattern.read(pattern, value);
        if (read == null) {
            throw new DateTimeParseException("Text '" + value + "' is not in the format '" + pattern + "'", value, 0);
        }
        return switch (type) {
            case DATE -> read.toLocalDate();
            case TIME -> read.toLocalTime();
            default -> TokenPattern.hasTime(pattern) ? read : read.toLocalDate();
        };
    }

    /**
     * The reverse of {@link #parse}: a parsed date or time of the given field type as the text it is in this format, a
     * {@code DateTime} in UTC. Anything else is returned as it is: a text, a time given for a {@code Date}, a year the
     * format's four digits cannot hold.
     */
    Object written(FieldType type, Object value) {
        LocalDateTime at = null;
        if (type == FieldType.DATE) {
            if (value instanceof LocalDate date) at = date.atStartOfDay();
        } else if (type == FieldType.TIME) {
            if (value instanceof LocalTime time) at = time.atDate(LocalDate.EPOCH);
        } else if (value instanceof LocalDateTime dateTime) {
            at = dateTime;
        } else if (value instanceof Instant || value instanceof OffsetDateTime || value instanceof ZonedDateTime) {
            Instant instant = value instanceof OffsetDateTime offset ? offset.toInstant()
                    : value instanceof ZonedDateTime zoned ? zoned.toInstant() : (Instant) value;
            at = LocalDateTime.ofInstant(instant, ZoneOffset.UTC);
        }
        String pattern = stringPattern(type);
        return at == null || pattern == null || at.getYear() < 0 || at.getYear() > 9999 ? value : TokenPattern.write(pattern, at);
    }

    /**
     * Translates a dref token pattern (YYYY MM DD HH mm ss) into the equivalent
     * {@link DateTimeFormatter} pattern.
     */
    public static String drefToJavaPattern(String drefPattern) {
        return dev.regl.TemporalFormats.tokenToJavaPattern(drefPattern);
    }
}
