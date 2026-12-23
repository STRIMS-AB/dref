package dev.dref;

import dev.regl.ParameterType;

import java.util.Map;

/**
 * A single transformation step applied to a mapped value.
 */
public record Transform(
    TransformType type,
    Object param
) {
    public Transform {
        validateParameter(type, param);
    }

    public Transform(TransformType type) {
        this(type, null);
    }

    public String typeCode() {
        return type.code();
    }

    private static void validateParameter(TransformType type, Object param) {
        ParameterType expected = type.parameterType();
        if (type.requiresParameter() && param == null) {
            throw new IllegalArgumentException("Transform '" + type.code() + "' requires a parameter of type " + expected + ".");
        }
        if (!type.requiresParameter()) {
            if (param != null) {
                throw new IllegalArgumentException("Transform '" + type.code() + "' does not accept a parameter.");
            }
            return;
        }
        boolean matches = switch (type) {
            case ROUND_TO -> param instanceof Number number && Values.isWhole(number);
            case REPLACE -> param instanceof Map<?, ?> parts && isReplacement(parts);
            case SUBSTRING -> param instanceof Map<?, ?> parts && isPosition(parts, "start") && isPosition(parts, "end");
            default -> switch (expected) {
                case STRING -> param instanceof String;
                case NUMBER -> param instanceof Number number && Values.isFinite(number);
                case BOOLEAN -> param instanceof Boolean;
                case OBJECT -> true;
                case LIST -> param instanceof java.util.Collection;
            };
        };
        if (!matches) {
            throw new IllegalArgumentException("Transform '" + type.code() + "' requires " + switch (type) {
                case ROUND_TO -> "a whole number of decimals";
                case REPLACE -> "a 'pattern', a text that is not empty, and takes a 'replacement', a text";
                case SUBSTRING -> "a 'start', an 'end' or both, whole numbers from 0 up";
                default -> "a parameter of type " + expected;
            } + ".");
        }
    }

    private static boolean isReplacement(Map<?, ?> parts) {
        return parts.get("pattern") instanceof String pattern && !pattern.isEmpty()
                && (!parts.containsKey("replacement") || parts.get("replacement") instanceof String);
    }

    private static boolean isPosition(Map<?, ?> parts, String name) {
        return !parts.containsKey(name)
                || parts.get(name) instanceof Number number && Values.isWhole(number) && number.doubleValue() >= 0;
    }
}
