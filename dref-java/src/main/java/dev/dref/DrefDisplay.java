package dev.dref;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Formats and validates DRef {@code display} instance labels (DRef 1.1.0): either a bare
 * property name ({@code "ProductName"}) or a template ({@code "{firstName} {lastName}"}).
 */
public final class DrefDisplay {

    private static final Pattern TOKEN = Pattern.compile("\\{([^}]+)}");

    private DrefDisplay() {}

    /** Returns every property name referenced by {@code display}. */
    public static List<String> referencedProperties(String display) {
        if (display == null || display.isBlank()) return List.of();
        String trimmed = display.trim();
        if (!trimmed.contains("{") && !trimmed.contains("}")) {
            return List.of(trimmed);
        }
        List<String> out = new ArrayList<>();
        Matcher m = TOKEN.matcher(trimmed);
        while (m.find()) {
            out.add(m.group(1).trim());
        }
        return out;
    }

    /** Returns {@code true} when braces in {@code display} are balanced and non-empty. */
    public static boolean hasValidSyntax(String display) {
        if (display == null || display.isBlank()) return true;
        int depth = 0;
        int tokenStart = -1;
        for (int i = 0; i < display.length(); i++) {
            char c = display.charAt(i);
            if (c == '{') {
                if (depth > 0) return false;
                depth = 1;
                tokenStart = i + 1;
            } else if (c == '}') {
                if (depth == 0 || display.substring(tokenStart, i).isBlank()) return false;
                depth = 0;
            }
        }
        return depth == 0;
    }

    /** Renders {@code display} against {@code instance}, or {@code null} when nothing resolves. */
    public static String format(String display, Map<String, ?> instance) {
        if (display == null || display.isBlank() || instance == null) return null;
        String trimmed = display.trim();
        if (!trimmed.contains("{")) {
            Object v = instance.get(trimmed);
            if (v == null) return null;
            String s = String.valueOf(v).trim();
            return s.isEmpty() ? null : s;
        }
        Matcher m = TOKEN.matcher(trimmed);
        StringBuilder out = new StringBuilder();
        boolean any = false;
        while (m.find()) {
            Object v = instance.get(m.group(1).trim());
            String s = v == null ? "" : String.valueOf(v).trim();
            if (!s.isEmpty()) any = true;
            m.appendReplacement(out, Matcher.quoteReplacement(s));
        }
        m.appendTail(out);
        if (!any) return null;
        String collapsed = out.toString().replaceAll("\\s{2,}", " ").trim();
        return collapsed.isEmpty() ? null : collapsed;
    }

    public static String format(DomainModel model, Map<String, ?> instance) {
        return model == null ? null : format(model.display(), instance);
    }
}
