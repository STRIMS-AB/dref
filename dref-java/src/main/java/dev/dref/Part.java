package dev.dref;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * An object of a document that is read, and its place in it: {@code models[0].properties[1]}. What it holds under a name has the
 * shape that is asked for, or the document is refused with a sentence that names the place (specification §5.6). A name
 * that holds {@code null} holds nothing.
 */
record Part(String place, Map<String, Object> held) {

    @SuppressWarnings("unchecked")
    static Part of(Object value, String place) {
        if (value instanceof Map<?, ?> map) return new Part(place, (Map<String, Object>) map);
        throw wrong(place, "an object", value);
    }

    String text(String name) {
        return read(name, String.class, "a text");
    }

    /** {@code true}, {@code false}, or {@code null} when it does not say. */
    Boolean flag(String name) {
        return read(name, Boolean.class, "true or false");
    }

    boolean isTrue(String name) {
        return Boolean.TRUE.equals(flag(name));
    }

    /** A number as an {@code int}, the nearest one when it is out of its reach. */
    Integer number(String name) {
        Number number = read(name, Number.class, "a number");
        return number == null ? null : Integer.valueOf(Values.toInt(number));
    }

    /** One of a few words, written exactly as {@code written} gives them. */
    <T> T word(String name, T[] words, Function<T, String> written) {
        Object value = held.get(name);
        if (value == null) return null;
        for (T word : words) {
            if (written.apply(word).equals(value)) return word;
        }
        String known = Stream.of(words).map(written).collect(Collectors.joining(", "));
        throw wrong(at(name), "one of " + known, value);
    }

    Part part(String name) {
        return held.get(name) == null ? null : of(held.get(name), at(name));
    }

    /** The objects of a list; none when there is no list. */
    List<Part> parts(String name) {
        return partsOrTexts(name, null);
    }

    /** The objects of a list in which a text {@code t} is short for the object <code>{ shortFor: t }</code>. */
    List<Part> partsOrTexts(String name, String shortFor) {
        List<Part> parts = new ArrayList<>();
        for (Object item : list(name)) {
            String at = at(name) + "[" + parts.size() + "]";
            parts.add(shortFor != null && item instanceof String ? new Part(at, Map.of(shortFor, item)) : of(item, at));
        }
        return parts;
    }

    List<String> texts(String name) {
        List<String> texts = new ArrayList<>();
        for (Object item : list(name)) {
            if (!(item instanceof String text)) throw wrong(at(name) + "[" + texts.size() + "]", "a text", item);
            texts.add(text);
        }
        return texts;
    }

    private List<?> list(String name) {
        List<?> list = read(name, List.class, "a list");
        return list == null ? List.of() : list;
    }

    private <T> T read(String name, Class<T> type, String expected) {
        Object value = held.get(name);
        if (value != null && !type.isInstance(value)) throw wrong(at(name), expected, value);
        return type.cast(value);
    }

    private String at(String name) {
        return place.isEmpty() ? name : place + "." + name;
    }

    private static IllegalArgumentException wrong(String place, String expected, Object value) {
        String got = value instanceof String text ? "'" + text + "'" : RecordCheck.describe(value);
        return new IllegalArgumentException((place.isEmpty() ? "The document" : place) + " must be " + expected + ", but got " + got + ".");
    }
}
