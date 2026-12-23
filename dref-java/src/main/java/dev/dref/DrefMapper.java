package dev.dref;

import dev.regl.ValidationError;

import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Applies a {@link MappingDefinition} to a foreign payload: reads each configured
 * field, runs its transform chain left to right, and assembles the target
 * instance map. It performs no validation of the incoming object — validating
 * it against its own model document is the caller's responsibility.
 */
public class DrefMapper {

    /**
     * Maps a foreign payload using only catalog transformations. A {@code custom}
     * transform in the document raises an IllegalArgumentException.
     */
    public static MappingResult map(Map<String, Object> source, MappingDefinition mapping) {
        return map(source, mapping, null, null, null);
    }

    /**
     * Maps a foreign payload. Custom transforms are resolved through {@code customResolver}
     * (e.g. a registered lambda keyed by the free-text parameter).
     */
    public static MappingResult map(
            Map<String, Object> source,
            MappingDefinition mapping,
            Function<String, Function<Object, Object>> customResolver
    ) {
        return map(source, mapping, customResolver, null, null);
    }

    /**
     * Maps a foreign payload. Custom transforms are resolved through {@code customResolver}.
     * {@code targetModel} and {@code domainFormats} tell the mapper which domain it is
     * importing into, so {@code formatDate} can emit the target model's format: the dref
     * domain {@code defaults.formats} selected by the mapped property's field type
     * (falling back to the ISO standard). With a {@code targetModel}, a {@code to} such as
     * {@code address.city} writes into the embedded value of that property, which is made
     * when it is not there yet; without one it is the name of a property like any other.
     */
    public static MappingResult map(
            Map<String, Object> source,
            MappingDefinition mapping,
            Function<String, Function<Object, Object>> customResolver,
            DomainModel targetModel,
            Formats domainFormats
    ) {
        if (source == null) {
            return MappingResult.invalid(List.of(new ValidationError(
                    mapping.name(), "required",
                    "Foreign payload must be a non-null map. Validate it against its source model document first.")));
        }

        Map<String, Object> target = new LinkedHashMap<>();
        for (FieldMapping field : mapping.fields()) {
            Object value = readSource(source, field);
            PropertyPath path = targetModel == null ? null : PropertyPath.of(targetModel, field.targetProperty());
            String outputFormat = (domainFormats != null ? domainFormats : Formats.ISO)
                    .outputSpec(path != null && path.isFound() ? path.property().type() : FieldType.DATETIME);
            Object mapped = applyChain(value, field.transforms(), customResolver, outputFormat);
            if (path != null && path.names().size() > 1) {
                writeInside(target, path.names(), mapped);
            } else {
                target.put(field.targetProperty(), mapped);
            }
        }
        return MappingResult.valid(target);
    }

    /**
     * Writes into the embedded values a path leads through. Each is copied first: an earlier field may
     * have put the payload's own object there. A {@code null} writes nothing, so that a payload without
     * an address does not make an empty one.
     */
    private static void writeInside(Map<String, Object> target, List<String> path, Object mapped) {
        if (mapped == null) return;
        int last = path.size() - 1;
        Map<String, Object> at = target;
        for (String holder : path.subList(0, last)) {
            Map<String, Object> value = new LinkedHashMap<>();
            if (at.get(holder) instanceof Map<?, ?> held) {
                held.forEach((key, inside) -> value.put(String.valueOf(key), inside));
            }
            at.put(holder, value);
            at = value;
        }
        at.put(path.get(last), mapped);
    }

    /**
     * Reads a mapping field's source value: a single {@code from} property
     * directly, or — for a multi-field mapping — the array of the source
     * properties' present values in declared order (absent/null sources are
     * skipped; when none is present the value is {@code null}, so the
     * transform chain passes it through untouched).
     */
    private static Object readSource(Map<String, Object> source, FieldMapping field) {
        if (!field.isMultiSource()) {
            return source.get(field.from());
        }
        List<Object> present = new ArrayList<>();
        for (String sourceProperty : field.sourceProperties()) {
            Object value = source.get(sourceProperty);
            if (value != null) {
                present.add(value);
            }
        }
        return present.isEmpty() ? null : present;
    }

    /**
     * Runs a transform chain left to right. Null passes through untouched except
     * through {@code default}, {@code constant} and {@code custom}. A step that cannot
     * be applied to its value leaves the value as it is.
     */
    public static Object applyChain(
            Object value,
            List<Transform> transforms,
            Function<String, Function<Object, Object>> customResolver
    ) {
        return applyChain(value, transforms, customResolver, Formats.ISO.dateTime());
    }

    private static Object applyChain(
            Object value,
            List<Transform> transforms,
            Function<String, Function<Object, Object>> customResolver,
            String outputFormat
    ) {
        Object current = value;
        for (Transform transform : transforms) {
            if (current == null
                    && transform.type() != TransformType.DEFAULT
                    && transform.type() != TransformType.CONSTANT
                    && transform.type() != TransformType.CUSTOM) {
                continue;
            }
            current = applyTransform(current, transform, customResolver, outputFormat);
        }
        return current;
    }

    public static Object applyTransform(Object value, Transform transform) {
        return applyTransform(value, transform, null);
    }

    public static Object applyTransform(
            Object value,
            Transform transform,
            Function<String, Function<Object, Object>> customResolver
    ) {
        return applyTransform(value, transform, customResolver, Formats.ISO.dateTime());
    }

    private static Object applyTransform(
            Object value,
            Transform transform,
            Function<String, Function<Object, Object>> customResolver,
            String outputFormat
    ) {
        TransformType type = transform.type();
        Object param = transform.param();
        String text = value instanceof String s ? s : null;
        Number number = value instanceof Number n ? n : null;
        return switch (type) {
            // STRING
            case LOWER_CASE -> text == null ? value : text.toLowerCase(Locale.ROOT);
            case UPPER_CASE -> text == null ? value : text.toUpperCase(Locale.ROOT);
            case TRIM -> text == null ? value : Values.trim(text);
            case PREFIX -> text == null ? value : param + text;
            case SUFFIX -> text == null ? value : text + param;
            case STRIP_PREFIX -> text != null && text.startsWith((String) param)
                    ? text.substring(((String) param).length()) : value;
            case STRIP_SUFFIX -> text != null && text.endsWith((String) param)
                    ? text.substring(0, text.length() - ((String) param).length()) : value;
            case REPLACE -> text == null ? value : replace(text, (Map<?, ?>) param);
            case SUBSTRING -> text == null ? value : substring(text, (Map<?, ?>) param);
            case JOIN -> join(value, (String) param);
            // NUMBER
            case MULTIPLY -> number == null ? value : finite(number.doubleValue() * ((Number) param).doubleValue(), value);
            case DIVIDE -> number == null ? value : finite(number.doubleValue() / ((Number) param).doubleValue(), value);
            case ABS -> number == null ? value : finite(Math.abs(number.doubleValue()), value);
            case ROUND -> number == null ? value : finite(round(number.doubleValue()), value);
            case ROUND_TO -> {
                double factor = Math.pow(10, ((Number) param).doubleValue());
                yield number == null ? value : finite(round(number.doubleValue() * factor) / factor, value);
            }
            // COERCION
            case TO_STRING -> toText(value);
            case TO_NUMBER -> toNumber(value);
            case TO_BOOLEAN -> toBoolean(value);
            // TEMPORAL
            case FORMAT_DATE -> formatDate(value, (String) param, outputFormat);
            // COMMON
            case DEFAULT -> value == null || (text != null && Values.isBlank(text)) ? param : value;
            case CONSTANT -> param;
            case CUSTOM -> custom(value, (String) param, customResolver);
        };
    }

    /** The result of a calculation, or the value as it came when there is no such number. */
    private static Object finite(double result, Object value) {
        return Double.isFinite(result) ? (Object) result : value;
    }

    /** The nearest whole number, a half upwards. {@link Math#round} stops at the largest {@code long}. */
    private static double round(double value) {
        double below = Math.floor(value);
        return value - below >= 0.5 ? below + 1 : below;
    }

    /**
     * Joins an array value (the multi-field mapping input) into a string
     * separated by the parameter; null entries are skipped. Non-array values, and
     * a list that holds a list or an object, pass through unchanged.
     */
    private static Object join(Object value, String separator) {
        List<?> items = Values.asList(value);
        if (items == null || items.stream().anyMatch(item -> Values.asList(item) != null || Records.isRecord(item))) {
            return value;
        }
        return items.stream().filter(Objects::nonNull).map(DrefMapper::toText).map(String::valueOf)
                .collect(Collectors.joining(separator));
    }

    private static String replace(String value, Map<?, ?> param) {
        Object replacement = param.get("replacement");
        return value.replace((String) param.get("pattern"), replacement == null ? "" : (String) replacement);
    }

    private static String substring(String value, Map<?, ?> param) {
        int start = position(param.get("start"), 0, value.length());
        int end = position(param.get("end"), value.length(), value.length());
        return end <= start ? "" : value.substring(start, end);
    }

    private static int position(Object given, int fallback, int length) {
        return given == null ? fallback : Math.min(Values.toInt((Number) given), length);
    }

    private static Object toText(Object value) {
        if (value instanceof Number number) return Values.plain(number);
        return value == null || Values.asList(value) != null || Records.isRecord(value) ? value : String.valueOf(value);
    }

    /** A decimal number written as text, such as {@code 12}, {@code -3.5} or {@code 1e3}. */
    private static final Pattern DECIMAL = Pattern.compile("[+-]?(\\d++(\\.\\d*+)?|\\.\\d++)([eE][+-]?\\d++)?");

    /** The number in a text, blanks around it left out, or {@code null} when it holds none, or none a double can hold. */
    private static Double decimal(String text) {
        String trimmed = Values.trim(text);
        if (!DECIMAL.matcher(trimmed).matches()) return null;
        double number = Double.parseDouble(trimmed);
        return Double.isFinite(number) ? number : null;
    }

    private static Object toNumber(Object value) {
        if (value instanceof Boolean b) return b ? 1 : 0;
        Double number = value instanceof String text ? decimal(text) : null;
        return number == null ? value : number;
    }

    private static Object toBoolean(Object value) {
        if (value instanceof Number n) return n.doubleValue() != 0;
        if (!(value instanceof String text)) return value;
        return switch (Values.trim(text).toLowerCase(Locale.ROOT)) {
            case "true", "1", "yes" -> true;
            case "false", "0", "no" -> false;
            default -> value;
        };
    }

    private static Object custom(Object value, String reference, Function<String, Function<Object, Object>> resolver) {
        if (resolver == null) {
            throw new IllegalArgumentException(
                    "Custom transform '" + reference + "' requires a custom resolver to be supplied to DrefMapper.");
        }
        Function<Object, Object> fn = resolver.apply(reference);
        if (fn == null) {
            throw new IllegalArgumentException("No custom transform registered for: " + reference);
        }
        return fn.apply(value);
    }

    /** The source format of {@code formatDate} for a number of seconds or milliseconds since 1970. */
    private static final String UNIX = "unix";

    private static Object formatDate(Object value, String source, String outputFormat) {
        if (value instanceof Number number) return fromUnix(number.doubleValue(), value, outputFormat);
        if (!(value instanceof String text)) return value;
        boolean unix = source.equals(UNIX);
        boolean blank = Values.isBlank(source);
        Double number = unix || blank ? decimal(text) : null;
        if (number != null) return fromUnix(number, value, outputFormat);
        LocalDateTime read = unix ? null : TokenPattern.read(blank ? Formats.ISO.dateTime() : source, Values.trim(text));
        return read == null ? value : written(read.toEpochSecond(ZoneOffset.UTC), outputFormat);
    }

    /** The first second of the year 0000 and the last one of 9999: a pattern writes the year with four digits. */
    private static final long FIRST_SECOND = -62_167_219_200L;
    private static final long LAST_SECOND = 253_402_300_799L;

    /**
     * Reads a number as seconds since 1970, or as milliseconds when it is beyond 10,000,000,000. A time of
     * another year than 0000 to 9999 has no text, which leaves the value as it came; an epoch output holds it.
     */
    private static Object fromUnix(double number, Object value, String outputFormat) {
        double seconds = Math.floor(Math.abs(number) > 10_000_000_000.0 ? number / 1000 : number);
        if (seconds >= FIRST_SECOND && seconds <= LAST_SECOND) return written((long) seconds, outputFormat);
        if (!Formats.isEpochNamed(outputFormat)) return value;
        double result = Formats.isEpochMillisNamed(outputFormat) ? seconds * 1000 : seconds;
        return Math.abs(result) < Long.MAX_VALUE ? (Object) (long) result : finite(result, value);
    }

    /**
     * Emits a temporal value in the resolved output format. {@code epoch} and
     * {@code epochMillis} outputs are whole numbers (Unix seconds / milliseconds);
     * any other format renders an ISO or dref-token pattern string.
     */
    private static Object written(long seconds, String outputFormat) {
        if (Formats.isEpochNamed(outputFormat)) {
            return Formats.isEpochMillisNamed(outputFormat) ? seconds * 1000L : seconds;
        }
        return TokenPattern.write(outputFormat, LocalDateTime.ofEpochSecond(seconds, 0, ZoneOffset.UTC));
    }
}
