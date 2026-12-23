package dev.dref;

import dev.regl.Rule;
import dev.regl.RuleEvaluator;
import dev.regl.RuleEvaluators;
import dev.regl.RuleType;
import dev.regl.ValidationError;
import dev.regl.ValidationResult;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.function.Predicate;

/**
 * Checks a record against its model, and the embedded values in it, all the way down (specification §5.3). It takes
 * plain values ({@link Records#plain}) and keeps what it finds, so one is made for each record. The rules are regl's;
 * DRef says which of them judge what, and when.
 */
final class RecordCheck {

    /** The domain's formats, or {@code null} when nobody gave them: a date or a time is then any text. */
    private final Formats formats;
    private final List<ValidationError> errors = new ArrayList<>();
    private final List<ValidationError> warnings = new ArrayList<>();

    RecordCheck(Formats formats) {
        this.formats = formats;
    }

    ValidationResult result() {
        return ValidationResult.of(errors, warnings);
    }

    void error(String field, String rule, String message) {
        errors.add(new ValidationError(field, rule, message));
    }

    /**
     * Checks each property of a model in a record.
     *
     * @param path   what stands before the name of a property in the {@code field} of an error: {@code address.}
     * @param needed whether a property has to be set when the model says so
     */
    void record(DomainModel model, Map<String, Object> data, String path, Predicate<Property> needed) {
        for (Property property : model.properties()) {
            Object value = data.get(property.name());
            String field = path + property.name();
            if (!isUnset(property, value)) {
                value(property, value, field, sibling -> model.property(sibling) == null ? null : data.get(sibling));
            } else if (needed.test(property)) {
                unset(property, value, field);
            }
        }
    }

    /** Checks one value on its own: with no record around it, a rule that names a sibling is left out. */
    void property(Property property, Object value) {
        if (isUnset(property, value)) unset(property, value, property.name());
        else value(property, value, property.name(), sibling -> null);
    }

    private static boolean isUnset(Property property, Object value) {
        return value == null || "".equals(value) && !property.list() && !property.isEmbeddedValue();
    }

    private void unset(Property property, Object value, String field) {
        if (property.required()) {
            error(field, "required", "Value is required and must not be " + (value == null ? "null." : "empty."));
        } else if (value == null) {
            for (Rule rule : property.rules()) {
                if (rule.isType(RuleType.NOT_NULL)) judge(rule, null, field, sibling -> null);
            }
        }
    }

    private void value(Property property, Object value, String field, Function<String, Object> siblings) {
        DomainModel model = property.embeddedModel(); // looked up once, however long the list
        if (!property.list()) {
            element(property, model, value, field, siblings);
            return;
        }
        List<?> items = Values.asList(value);
        if (items == null) {
            error(field, "type", "Value must be of type LIST, but got " + describe(value) + ".");
            return;
        }
        for (Rule rule : property.rules()) {
            // regl compares the elements by Java's equals, which takes 1 and 1.0 for two different numbers.
            Object judged = rule.isType(RuleType.UNIQUE) ? Values.comparable(items) : items;
            if (isListRule(rule)) judge(rule, judged, field, siblings);
        }
        int index = 0;
        for (Object item : items) {
            element(property, model, item, field + "[" + index++ + "]", siblings);
        }
    }

    /** Whether a rule judges a list itself ({@code range}, {@code unique}) and not its elements. */
    static boolean isListRule(Rule rule) {
        return RuleEvaluators.find(rule.code()).map(e -> e.targetType() == dev.regl.TargetType.LIST).orElse(false);
    }

    /** Checks the value of a property that is no list, or one element of a list; {@code model} is that of an embedded value. */
    private void element(Property property, DomainModel model, Object value, String field, Function<String, Object> siblings) {
        Object judged = property.isEmbeddedValue() ? embedded(property, model, value, field) : scalar(property, value, field);
        if (judged == null) return;
        for (Rule rule : property.rules()) {
            if (rule.isType(RuleType.NOT_NULL) || property.list() && isListRule(rule)) continue;
            judge(rule, judged, field, siblings);
        }
    }

    /** The value as a record, checked against its model, or {@code null} after an error that says why it cannot be. */
    private Object embedded(Property property, DomainModel model, Object value, String field) {
        String type = DrefDomain.EMBEDDED_VALUE_PREFIX + property.embeddedModelName();
        if (!(value instanceof Map<?, ?>)) {
            // Any other object was read as a map, so one that is left leads back to itself.
            error(field, "type", Records.isRecord(value) ? "Value must not hold itself."
                    : "Value must be an embedded '" + type + "', but got " + describe(value) + ".");
            return null;
        }
        if (model == null) {
            error(field, "unknownEmbeddedValue",
                    "Value cannot be checked: no model '" + type + "' is there (declare it in the domain of this model).");
            return null;
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> data = (Map<String, Object>) value;
        record(model, data, field + ".", inside -> true);
        return data;
    }

    /** The value, or {@code null} after an error of type or format. */
    private Object scalar(Property property, Object value, String field) {
        FieldType type = property.type();
        boolean temporal = type.isTemporal();
        if (temporal && value != null && formats != null && formats.stringPattern(type) == null) {
            if (value instanceof Number number && Values.isWhole(number)) return number;
            error(field, "format", "Value must be a whole number of Unix " + Formats.epochUnit(formats.forType(type)) + ".");
            return null;
        }
        boolean right = switch (type) {
            case STRING, DATE, DATETIME, TIME -> value instanceof String;
            case NUMBER -> value instanceof Number number && Values.isFinite(number);
            case INTEGER -> value instanceof Number number && Values.isWhole(number);
            case BOOLEAN -> value instanceof Boolean;
            case INFERRED -> value != null;
        };
        if (!right) {
            error(field, "type", "Value must be of type " + type.name() + ", but got " + describe(value) + ".");
            return null;
        }
        if (temporal && formats != null && !formats.matches(type, (String) value)) {
            error(field, "format", "Value '" + value + "' does not match date format '" + formats.stringPattern(type) + "'.");
            return null;
        }
        return value;
    }

    /**
     * Runs one rule. One that names a sibling takes the sibling's value as its parameter, and is left out when that is
     * unset or cannot be a parameter of the rule (specification §4.3).
     */
    private void judge(Rule rule, Object value, String field, Function<String, Object> siblings) {
        RuleEvaluator<?> evaluator = RuleEvaluators.require(rule.code());
        Object param = rule.value();
        String sibling = RuleParameters.sibling(param);
        if (sibling != null) {
            param = siblings.apply(sibling);
            if (!RuleParameters.canBe(rule.code(), param)) return;
        }
        param = RuleParameters.fitted(rule.code(), param);
        if (!RuleEvaluators.test(evaluator, value, param)) {
            (rule.warnOnly() ? warnings : errors).add(new ValidationError(field, rule.code(),
                    RuleEvaluators.message(evaluator, field, value, param)));
        }
    }

    /** What a value is, in the words of regl's own messages. */
    static String describe(Object value) {
        if (value == null) return "null";
        if (value instanceof String) return "STRING";
        if (value instanceof Number number) return Values.isFinite(number) ? "NUMBER" : number.toString();
        if (value instanceof Boolean) return "BOOLEAN";
        if (value instanceof Map<?, ?>) return "OBJECT";
        if (value instanceof Collection<?> || value.getClass().isArray()) return "LIST";
        return value.getClass().getSimpleName();
    }
}
