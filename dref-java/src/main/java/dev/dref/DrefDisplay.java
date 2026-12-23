package dev.dref;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Formats and validates DRef {@code display} instance labels (specification §2.6): either a bare
 * property name ({@code "ProductName"}) or a template ({@code "{firstName} {lastName}"}). A name may
 * lead into an embedded value: {@code "{address.city}"}.
 */
public final class DrefDisplay {

    private static final Pattern TOKEN = Pattern.compile("\\{([^}]+)}");

    private DrefDisplay() {}

    /** Returns every property name referenced by {@code display}, as it is written: {@code address.city}. */
    public static List<String> referencedProperties(String display) {
        if (Values.isBlank(display)) return List.of();
        List<String> out = new ArrayList<>();
        Matcher m = TOKEN.matcher(asTemplate(display));
        while (m.find()) {
            out.add(Values.trim(m.group(1)));
        }
        return out;
    }

    /** Returns {@code true} when braces in {@code display} are balanced and non-empty. */
    public static boolean hasValidSyntax(String display) {
        if (Values.isBlank(display)) return true;
        int depth = 0;
        int tokenStart = -1;
        for (int i = 0; i < display.length(); i++) {
            char c = display.charAt(i);
            if (c == '{') {
                if (depth > 0) return false;
                depth = 1;
                tokenStart = i + 1;
            } else if (c == '}') {
                if (depth == 0 || Values.isBlank(display.substring(tokenStart, i))) return false;
                depth = 0;
            }
        }
        return depth == 0;
    }

    /**
     * Renders {@code display} against {@code instance}, or {@code null} when nothing resolves. No model says
     * here what {@code address.city} is: the property of that whole name when the instance has it, else
     * the property {@code city} of the object in {@code address}.
     */
    public static String format(String display, Map<String, ?> instance) {
        return instance == null ? null : render(display, name -> valueAt(instance, name));
    }

    /** Renders the {@code display} of {@code model}, or {@code null} when it has none or nothing resolves. */
    public static String format(DomainModel model, Map<String, ?> instance) {
        if (model == null || instance == null) return null;
        return render(model.display(), path -> {
            Object at = instance;
            for (String name : PropertyPath.of(model, path).names()) at = member(at, name);
            return at;
        });
    }

    /** A property name alone is short for a template that shows it. */
    private static String asTemplate(String display) {
        return display.contains("{") || display.contains("}") ? display : "{" + display + "}";
    }

    private static String render(String display, Function<String, Object> values) {
        if (Values.isBlank(display)) return null;
        Matcher m = TOKEN.matcher(asTemplate(display));
        StringBuilder out = new StringBuilder();
        boolean any = false;
        while (m.find()) {
            String shown = shown(values.apply(Values.trim(m.group(1))));
            if (!shown.isEmpty()) any = true;
            m.appendReplacement(out, Matcher.quoteReplacement(shown));
        }
        m.appendTail(out);
        return any ? Values.collapse(out.toString()) : null;
    }

    private static Object valueAt(Object holder, String name) {
        Object whole = member(holder, name);
        int dot = name.indexOf('.');
        return whole != null || dot < 0 ? whole : valueAt(member(holder, name.substring(0, dot)), name.substring(dot + 1));
    }

    private static Object member(Object holder, String name) {
        if (holder instanceof Map<?, ?> map) return map.get(name);
        Map<String, Object> record = Records.read(holder);
        return record == null ? null : record.get(name);
    }

    /** What a label shows of a value: nothing of an object, and of a list what it shows of each element. */
    private static String shown(Object value) {
        if (value instanceof Number number) return Values.plain(number);
        List<?> items = Values.asList(value);
        if (items != null) {
            return items.stream().map(DrefDisplay::shown).filter(text -> !text.isEmpty()).collect(Collectors.joining(", "));
        }
        return value == null || Records.isRecord(value) ? "" : Values.collapse(String.valueOf(value));
    }
}
