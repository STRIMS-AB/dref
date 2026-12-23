package dev.dref;

import java.lang.reflect.Array;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;

/**
 * What DRef says of a value whatever its property: when two are equal, when a number is whole,
 * how it is written, and what a blank is.
 */
final class Values {

    private static final Pattern BLANKS = Pattern.compile("[ \\t\\r\\n\\u00a0]+");

    private Values() {}

    /** Whether two values hold the same data (specification §4.8). */
    static boolean equal(Object a, Object b) {
        return Objects.equals(comparable(a), comparable(b));
    }

    /**
     * A stand-in for a value, which Java's {@code equals} compares as DRef does: numbers by their
     * value, lists in order, objects whatever the order of their keys. A set of them finds a
     * double in a long list in one pass.
     */
    static Object comparable(Object value) {
        if (value instanceof Number number) {
            return isFinite(number) ? decimal(number).stripTrailingZeros() : number.doubleValue();
        }
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> out = new HashMap<>();
            map.forEach((key, held) -> out.put(String.valueOf(key), comparable(held)));
            return out;
        }
        List<?> list = asList(value);
        if (list == null) return value;
        List<Object> out = new ArrayList<>(list.size());
        for (Object item : list) out.add(comparable(item));
        return out;
    }

    /** The elements of a list or of an array, or {@code null} when the value is neither. */
    static List<?> asList(Object value) {
        if (value instanceof List<?> list) return list;
        if (value instanceof Collection<?> items) return new ArrayList<>(items);
        if (value == null || !value.getClass().isArray()) return null;
        List<Object> out = new ArrayList<>();
        for (int i = 0; i < Array.getLength(value); i++) out.add(Array.get(value, i));
        return out;
    }

    /** Whether a number is one JSON can hold: neither infinite nor {@code NaN}, nor too large for a double. */
    static boolean isFinite(Number number) {
        return Double.isFinite(number.doubleValue());
    }

    /** Whether a number has no fraction, whatever its class: {@code 3.0} is whole. */
    static boolean isWhole(Number number) {
        return isFinite(number) && decimal(number).stripTrailingZeros().scale() <= 0;
    }

    /** A whole number as an {@code int}, the nearest one when it is out of its reach. */
    static int toInt(Number number) {
        return (int) number.doubleValue(); // a double too large for an int becomes the largest int
    }

    /** A number in plain digits: without an exponent, and without a fraction when it is whole. */
    static String plain(Number number) {
        if (number.doubleValue() == 0) return "0";
        return isFinite(number) ? decimal(number).stripTrailingZeros().toPlainString() : number.toString();
    }

    private static BigDecimal decimal(Number number) {
        if (number instanceof BigDecimal decimal) return decimal;
        if (number instanceof BigInteger integer) return new BigDecimal(integer);
        if (number instanceof Integer || number instanceof Long) return BigDecimal.valueOf(number.longValue());
        try {
            return new BigDecimal(number.toString());
        } catch (NumberFormatException e) {
            return BigDecimal.valueOf(number.doubleValue());
        }
    }

    /** Whether a text holds nothing but blanks: spaces, no-break spaces, tabs and line breaks. */
    static boolean isBlank(String text) {
        return text == null || trim(text).isEmpty();
    }

    /** A text without the blanks at its two ends. */
    static String trim(String text) {
        int start = 0;
        int end = text.length();
        while (start < end && isBlank(text.charAt(start))) start++;
        while (end > start && isBlank(text.charAt(end - 1))) end--;
        return text.substring(start, end);
    }

    /** A text without the blanks at its two ends, and with one space for each run of them inside. */
    static String collapse(String text) {
        return trim(BLANKS.matcher(text).replaceAll(" "));
    }

    private static boolean isBlank(char c) {
        return c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\u00a0';
    }
}
