package dev.dref;

import dev.regl.Field;
import dev.regl.ParameterType;
import dev.regl.Range;
import dev.regl.Rule;
import dev.regl.RuleEvaluator;
import dev.regl.RuleEvaluators;
import dev.regl.RuleType;
import dev.regl.TargetType;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.PatternSyntaxException;

/**
 * What a rule takes as its parameter (specification §4.7, and §4.3 for one that names a sibling property).
 * regl refuses some wrong parameters when a rule is made, others when it runs, and lets others pass; here they are
 * all told before a value is checked.
 */
final class RuleParameters {

    private static final Set<String> TAKES_A_WHOLE_NUMBER = Set.of(
            RuleType.MIN_LENGTH.code(), RuleType.MAX_LENGTH.code(), RuleType.LENGTH.code(), RuleType.PRECISION.code());

    /** regl's limit on a {@code pattern}: a longer one is refused when it is evaluated. */
    private static final int MAX_PATTERN_LENGTH = 1000;

    /** A pattern and a date format that every version of regl takes. */
    private static final String PLAIN = "YYYY";

    private RuleParameters() {}

    /**
     * The property a parameter names: {@code startDate} for {@code "$startDate"}, an empty text for {@code "$"}, and
     * {@code null} for a parameter that names none.
     */
    static String sibling(Object param) {
        return param instanceof String text && text.startsWith("$") ? text.substring(1) : null;
    }

    /**
     * What is wrong with the parameter a rule is written with, to be read after the name of the rule, or {@code null}
     * when nothing is. One that names a sibling is right wherever the rule takes a text or a number.
     */
    static String problem(String code, Object param) {
        if (DrefDomain.IMMUTABLE_RULE.equals(code)) {
            return param == null ? null : "takes no parameter";
        }
        if (sibling(param) != null && takesASibling(code)) return null;
        return problemOfValue(code, param);
    }

    /** Whether the value of a sibling can be the parameter of a rule. */
    static boolean canBe(String code, Object value) {
        if (problemOfValue(code, value) != null) return false;
        return !RuleType.PATTERN.code().equals(code) || problemOfPattern((String) value) == null;
    }

    private static boolean takesASibling(String code) {
        RuleType builtIn = RuleType.fromCodeOrNull(code);
        if (builtIn == null) return RuleEvaluators.find(code).map(evaluator -> !takesNone(evaluator)).orElse(true);
        return builtIn.parameterType() == ParameterType.STRING || builtIn.parameterType() == ParameterType.NUMBER;
    }

    private static String problemOfValue(String code, Object param) {
        RuleEvaluator<?> evaluator = RuleEvaluators.find(code).orElse(null);
        if (evaluator == null) return null; // an unknown rule: nothing tells what it takes
        if (takesNone(evaluator)) {
            return param == null ? null : "takes no parameter";
        }
        if (param == null || "".equals(param)) {
            return "needs a parameter";
        }
        RuleType builtIn = RuleType.fromCodeOrNull(code);
        ParameterType type = builtIn == null ? null : builtIn.parameterType();
        if (type == ParameterType.LIST) {
            return param instanceof Collection<?> texts && !texts.isEmpty() && texts.stream().allMatch(String.class::isInstance)
                    ? null : "takes a list of one text or more";
        }
        if (type == ParameterType.OBJECT) {
            return range(param) != null ? null
                    : "takes a min and a max, whole numbers from 0 up, the min not above the max";
        }
        if (type == ParameterType.NUMBER) {
            boolean whole = TAKES_A_WHOLE_NUMBER.contains(code);
            return param instanceof Number number && (whole ? Values.isWhole(number) : Values.isFinite(number)) ? null
                    : whole ? "takes a whole number" : "takes a number";
        }
        if (!evaluator.parameterType().isInstance(converted(evaluator, param))) {
            return type == ParameterType.STRING ? "takes a text"
                    : "takes a parameter of type " + evaluator.parameterType().getSimpleName();
        }
        if (builtIn == RuleType.DATE_FORMAT) {
            String refused = refusal(builtIn, (String) param);
            return refused == null ? null : "takes another format: " + refused;
        }
        return null;
    }

    /** What is wrong with a regular expression, or {@code null}: what regl says when it runs it. */
    static String problemOfPattern(String regex) {
        if (regex.length() > MAX_PATTERN_LENGTH) {
            return "Regex pattern is longer than " + MAX_PATTERN_LENGTH + " characters.";
        }
        return refusal(RuleType.PATTERN, regex);
    }

    /**
     * Why regl cannot run a rule with this pattern or date format, or {@code null} when it can. regl itself is asked,
     * since its versions differ: 0.1 takes what {@code java.util.regex} takes and says no when the rule runs, 0.2 has
     * a matcher of its own that takes less, limits a date format too, and says no when the field is made.
     */
    private static String refusal(RuleType type, String param) {
        try {
            Field.of(TargetType.STRING, List.of(new Rule(type, param)));
            RuleEvaluators.test(RuleEvaluators.require(type.code()), "", param);
            return null;
        } catch (PatternSyntaxException e) {
            return e.getDescription() + (e.getIndex() >= 0 ? " near index " + e.getIndex() : "");
        } catch (IllegalArgumentException e) {
            return e.getMessage();
        }
    }

    /**
     * The rule to ask regl whether it fits a type. A pattern or a date format that regl refuses is another error than a
     * rule for another type, so it is left out.
     */
    static Rule forItsType(Rule rule) {
        return rule.isType(RuleType.PATTERN) || rule.isType(RuleType.DATE_FORMAT) ? new Rule(rule.builtInType(), PLAIN) : rule;
    }

    /**
     * A parameter in the class the rule's evaluator reads it in.
     *
     * @throws IllegalArgumentException when it is not one the rule takes, which the validation of the model reports
     */
    static Object fitted(String code, Object param) {
        RuleEvaluator<?> evaluator = RuleEvaluators.require(code);
        if (param == null && takesNone(evaluator)) return null;
        Object fitted = converted(evaluator, param);
        if (takesNone(evaluator) || !evaluator.parameterType().isInstance(fitted)) {
            throw new IllegalArgumentException("Rule '" + code + "' " + problemOfValue(code, param) + ", got " + param + ".");
        }
        return fitted;
    }

    private static boolean takesNone(RuleEvaluator<?> evaluator) {
        Class<?> type = evaluator.parameterType();
        return type == null || type == Void.class || type == void.class;
    }

    /**
     * JSON readers give a whole number as a {@code Long} or a {@code Double} too. One out of an {@code Integer}'s reach
     * becomes the nearest one: no text and no list is that long.
     */
    private static Object converted(RuleEvaluator<?> evaluator, Object param) {
        Class<?> type = evaluator.parameterType();
        if (type == Integer.class && param instanceof Number number && Values.isWhole(number)) return Values.toInt(number);
        if (type == List.class) return Values.asList(param);
        if (type == Range.class) return range(param);
        return param;
    }

    /**
     * The bounds of a list's size, as a {@link Range} or as a document writes them
     * ({@code {"min": 1, "max": 5}}), or {@code null} when they are none.
     */
    private static Range range(Object param) {
        if (param instanceof Range range) {
            return range.max() != null && range.max() < 0 ? null : range;
        }
        if (!(param instanceof Map<?, ?> bounds) || !isBound(bounds, "min") || !isBound(bounds, "max")) return null;
        Number min = (Number) bounds.get("min");
        Number max = (Number) bounds.get("max");
        if (min != null && max != null && min.doubleValue() > max.doubleValue()) return null;
        return new Range(min == null ? null : Values.toInt(min), max == null ? null : Values.toInt(max));
    }

    private static boolean isBound(Map<?, ?> bounds, String name) {
        return !bounds.containsKey(name)
                || bounds.get(name) instanceof Number number && Values.isWhole(number) && number.doubleValue() >= 0;
    }
}
