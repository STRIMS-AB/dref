package dev.dref;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * The {@code extensions} of a domain, a model or a property: what a host keeps in a document for its own use
 * (specification §5.5).
 */
final class Extensions {

    private static final Pattern KEY = Pattern.compile("[a-z0-9-]+(\\.[a-z0-9-]+)+");
    /** Keys that start with it belong to the specification, which defines none so far. */
    private static final String RESERVED = "dref.";

    private Extensions() {}

    /** The extensions in the order they are written; an empty map when there are none. */
    static Map<String, Object> copyOf(Map<String, Object> extensions) {
        return extensions == null || extensions.isEmpty()
                ? Map.of()
                : Collections.unmodifiableMap(new LinkedHashMap<>(extensions));
    }

    /** The extensions with one more, or with another value for the key. */
    static Map<String, Object> with(Map<String, Object> extensions, String key, Object value) {
        Map<String, Object> next = new LinkedHashMap<>(extensions);
        next.put(key, value);
        return Collections.unmodifiableMap(next);
    }

    /** Whether a key is an {@code <owner>.<name>} of its own and its value an object. */
    static boolean isWellFormed(String key, Object value) {
        return key != null && KEY.matcher(key).matches() && !key.startsWith(RESERVED) && value instanceof Map<?, ?>;
    }
}
