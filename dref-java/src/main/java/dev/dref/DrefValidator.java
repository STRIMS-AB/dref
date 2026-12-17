package dev.dref;

import dev.regl.Rule;
import dev.regl.RuleEvaluators;
import dev.regl.RuleType;
import dev.regl.TargetType;
import dev.regl.ParameterType;
import dev.regl.ValidationResult;
import dev.regl.ValidationError;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.time.temporal.TemporalAccessor;
import java.util.*;
import java.util.function.Consumer;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;

public class DrefValidator {

    private static final Pattern MODEL_NAME_PATTERN = Pattern.compile("^[A-Z][a-zA-Z0-9_]*$");
    private static final Pattern SCOPE_NAME_PATTERN = Pattern.compile("^[a-z0-9_-]+$");

    /**
     * Validates domain model definition itself (name, optional scope reference,
     * cardinality, unique property names, mapping definitions, and that every
     * rule can run on its property: see {@link #validateModel(DomainModel, Formats)}).
     */
    public static ValidationResult validateModel(DomainModel model) {
        return validateModel(model, null);
    }

    /**
     * As {@link #validateModel(DomainModel)}, with the domain's formats: a {@code Date},
     * {@code DateTime} or {@code Time} property whose format is {@code epoch} or
     * {@code epochMillis} holds a number, so its rules must be rules for a number of
     * seconds or milliseconds. {@link #validateDomain} passes the domain's own.
     *
     * <p>A rule that cannot run on its property is reported (specification §4.7), with the
     * property as {@code field}, the rule's code as {@code value}, and why as
     * {@code message}: {@code unknownRule} (no evaluator for its code),
     * {@code ruleType} (it targets another type, such as {@code positive} on a
     * {@code String}, or {@code range} on a property that is not a list),
     * {@code rulePattern} (a {@code pattern} that is not a regular expression).
     */
    public static ValidationResult validateModel(DomainModel model, Formats formats) {
        List<ValidationError> errors = new ArrayList<>();

        if (model.name() == null || !MODEL_NAME_PATTERN.matcher(model.name()).matches()) {
            errors.add(new ValidationError("name", "pattern", null, "Model name must be PascalCase alphanumeric (e.g. 'Customer', 'PaymentIntent')."));
        }

        if (model.scope() != null && !SCOPE_NAME_PATTERN.matcher(model.scope()).matches()) {
            errors.add(new ValidationError("scope", "pattern", null, "Model scope must be a lowercase kebab-case scope identifier (e.g. 'catalog', 'orders')."));
        }

        if (model.ttl() != null && !model.ttl().isBlank() && !DrefDuration.isValid(model.ttl())) {
            errors.add(new ValidationError("ttl", "pattern", model.ttl(),
                    "Model ttl must be a positive integer followed by s, m, h, d, M, or y (e.g. '30d', '24h')."));
        }

        if (model.count() != null && model.count().max() != null && model.count().max() < 0) {
            errors.add(new ValidationError("count", "range", null,
                    "Model count.max must be non-negative."));
        }

        Set<String> propertyNames = new HashSet<>();
        for (Property prop : model.properties()) {
            if (!propertyNames.add(prop.name())) {
                errors.add(new ValidationError(prop.name(), "duplicateProperty", null, "Duplicate property name in model: " + prop.name()));
            }
            if (prop.relation() != null) {
                if (!prop.isModelReference()) {
                    errors.add(new ValidationError(prop.name(), "invalidRelation", null,
                            "Property '" + prop.name() + "' declares a relation but its type is not a '#Model' reference."));
                } else {
                    if (prop.relation().as() != null && !PropertyRelation.isValidName(prop.relation().as())) {
                        errors.add(new ValidationError(prop.name(), "invalidRelationName", prop.relation().as(),
                                "Relation name '" + prop.relation().as() + "' must start with a letter, contain only letters/digits/underscores (max 64), and not be 'none'."));
                    }
                    if (prop.relation().inverse() != null && !PropertyRelation.isValidName(prop.relation().inverse())) {
                        errors.add(new ValidationError(prop.name(), "invalidRelationName", prop.relation().inverse(),
                                "Inverse relation name '" + prop.relation().inverse() + "' must start with a letter, contain only letters/digits/underscores (max 64), and not be 'none'."));
                    }
                }
            }
        }

        if (model.display() != null && !model.display().isBlank()) {
            if (!DrefDisplay.hasValidSyntax(model.display())) {
                errors.add(new ValidationError("display", "pattern", model.display(),
                        "Model display template has unbalanced or empty braces: " + model.display()));
            } else {
                for (String ref : DrefDisplay.referencedProperties(model.display())) {
                    if (!propertyNames.contains(ref)) {
                        errors.add(new ValidationError("display", "unknownDisplayProperty", ref,
                                "Model display references unknown property '" + ref + "'."));
                    }
                }
            }
        }

        Map<String, FieldType> propTypes = new LinkedHashMap<>();
        for (Property prop : model.properties()) {
            propTypes.putIfAbsent(prop.name(), prop.type());
        }
        for (Property prop : model.properties()) {
            for (Rule c : prop.rules()) {
                ValidationError ruleError = ruleError(c, prop, formats);
                if (ruleError != null) {
                    errors.add(ruleError);
                }
                ValidationError refError = fieldRefError(c, prop, propTypes);
                if (refError != null) {
                    errors.add(refError);
                }
            }
        }

        if (model.classify() == ModelType.ENTITY
                && model.properties().stream().noneMatch(Property::key)) {
            errors.add(new ValidationError("key", "required",
                    "Entity model '" + model.name() + "' must declare at least one key property."));
        }

        for (MappingDefinition mapping : model.mapsFrom()) {
            errors.addAll(validateMappingDefinition(mapping).errors());
            for (FieldMapping field : mapping.fields()) {
                String target = field.targetProperty();
                if (target != null && !propertyNames.contains(target)) {
                    errors.add(new ValidationError("mapsFrom." + mapping.name(), "unknownMappingTarget", target,
                            "Mapping '" + mapping.name() + "' targets unknown property '" + target + "' on model '" + model.name() + "'."));
                }
            }
        }

        return ValidationResult.of(errors);
    }

    /** regl's limit on a {@code pattern}: a longer one is refused when it is evaluated. */
    private static final int MAX_PATTERN_LENGTH = 1000;

    /**
     * Why {@code rule} cannot run on {@code prop}'s values, or {@code null} when it runs: the
     * same checks regl makes when it validates a value, made without one, so a domain that
     * validates never fails on a rule later.
     */
    private static ValidationError ruleError(Rule rule, Property prop, Formats formats) {
        String code = rule.code();
        try {
            RuleEvaluators.require(code);
        } catch (IllegalArgumentException e) {
            return new ValidationError(prop.name(), "unknownRule", code, e.getMessage());
        }
        try {
            dev.regl.Field.of(isListRule(rule) && prop.list() ? TargetType.LIST : valueType(prop, formats), List.of(rule));
        } catch (IllegalArgumentException e) {
            return new ValidationError(prop.name(), "ruleType", code, e.getMessage());
        }
        if (rule.isType(RuleType.PATTERN) && rule.value() instanceof String regex && !isFieldRef(regex)) {
            if (regex.length() > MAX_PATTERN_LENGTH) {
                return new ValidationError(prop.name(), "rulePattern", code,
                        "Regex pattern is longer than " + MAX_PATTERN_LENGTH + " characters.");
            }
            try {
                Pattern.compile(regex);
            } catch (PatternSyntaxException e) {
                return new ValidationError(prop.name(), "rulePattern", code,
                        e.getDescription() + (e.getIndex() >= 0 ? " near index " + e.getIndex() : ""));
            }
        }
        return null;
    }

    /** Whether a rule speaks about a list itself ({@code range}, {@code unique}) rather than its elements. */
    private static boolean isListRule(Rule rule) {
        return RuleEvaluators.find(rule.code()).map(e -> e.targetType() == TargetType.LIST).orElse(false);
    }

    /**
     * Validates a cross-field reference parameter ("$fieldName"): the target
     * must name another property of the same model (never the constrained
     * property itself) whose field type is compatible with the rule's
     * parameter type. Returns the error to report, or {@code null} when the
     * reference is valid (or the rule carries no reference).
     */
    private static boolean isFieldRef(Object param) {
        return param instanceof String s && s.startsWith("$") && s.length() > 1;
    }

    private static ValidationError fieldRefError(Rule c, Property prop, Map<String, FieldType> propTypes) {
        // regl renamed a rule's parameter accessor param() -> value() when it
        // settled that the argument and the document value are different things.
        if (!isFieldRef(c.value())) {
            return null;
        }
        String target = ((String) c.value()).substring(1);
        if (target.isEmpty()) {
            return new ValidationError(prop.name(), "fieldRef",
                    "Rule '" + c.code() + "' on '" + prop.name() + "' has an empty field reference.");
        }
        if (!propTypes.containsKey(target)) {
            return new ValidationError(prop.name(), "unknownFieldRef",
                    "Rule '" + c.code() + "' on '" + prop.name() + "' references unknown property '" + target + "'.");
        }
        if (target.equals(prop.name())) {
            return new ValidationError(prop.name(), "selfFieldRef",
                    "Rule '" + c.code() + "' on '" + prop.name() + "' must not reference the property itself.");
        }
        RuleType builtIn = RuleType.fromCodeOrNull(c.code());
        if (builtIn == null) {
            return null; // custom rule: its parameter type is not known here
        }
        ParameterType expected = builtIn.parameterType();
        FieldType targetType = propTypes.get(target);
        boolean compatible = (expected == ParameterType.NUMBER && targetType == FieldType.NUMBER)
                || (expected == ParameterType.STRING && targetType == FieldType.STRING)
                || (expected == ParameterType.BOOLEAN && targetType == FieldType.BOOLEAN);
        if (!compatible) {
            return new ValidationError(prop.name(), "fieldRefType",
                    "Rule '" + c.code() + "' expects a " + expected + " parameter, but property '" + target + "' is a " + targetType + ".");
        }
        return null;
    }

    /**
     * Validates a mapping definition: name presence and unique source fields.
     */
    public static ValidationResult validateMappingDefinition(MappingDefinition mapping) {
        if (mapping == null || mapping.name() == null || mapping.name().isBlank()) {
            return ValidationResult.invalid(List.of(
                    new ValidationError("name", "required", null, "Mapping definition requires a name.")));
        }
        List<ValidationError> errors = new ArrayList<>();
        Set<String> sourceFields = new HashSet<>();
        for (FieldMapping field : mapping.fields()) {
            for (String sourceProperty : field.sourceProperties()) {
                if (!sourceFields.add(sourceProperty)) {
                    errors.add(new ValidationError(sourceProperty, "duplicateFrom",
                            "Duplicate source field in mapping: " + sourceProperty));
                }
            }
        }
        return ValidationResult.of(errors);
    }

    /**
     * Validates a full Domain Document: its configuration (name, default formats),
     * duplicate scope names, duplicate model names (domain-wide), each model, that
     * each model's optional scope reference targets a declared scope, and every
     * embedded mapping definition.
     */
    public static ValidationResult validateDomain(DrefDomain domain) {
        List<ValidationError> errors = new ArrayList<>();
        List<ValidationError> warnings = new ArrayList<>();

        if (domain.name() == null || domain.name().isBlank()) {
            errors.add(new ValidationError("name", "required", null, "Domain document must have a name."));
        }

        Formats formats = domain.formats();
        checkFormat("date", formats.date(), errors);
        checkFormat("time", formats.time(), errors);
        checkFormat("dateTime", formats.dateTime(), errors);

        Set<String> scopeNames = new HashSet<>();
        for (DomainScope scope : domain.scopes()) {
            if (!scopeNames.add(scope.name())) {
                errors.add(new ValidationError("scopes", "duplicateScope", null, "Duplicate scope name: " + scope.name()));
            }
        }

        Map<String, DomainModel> byName = new LinkedHashMap<>();
        Set<String> modelNames = new HashSet<>();
        for (DomainModel model : domain.models()) {
            if (model.name() != null) {
                if (!modelNames.add(model.name())) {
                    errors.add(new ValidationError(model.name(), "duplicateModel", null, "Duplicate model name within domain: " + model.name()));
                } else {
                    byName.put(model.name(), model);
                }
            }
            if (model.scope() != null && !scopeNames.contains(model.scope())) {
                errors.add(new ValidationError(model.name(), "unknownScope", null, "Model '" + model.name() + "' references unknown scope '" + model.scope() + "'."));
            }
            ValidationResult modelResult = validateModel(model, formats);
            errors.addAll(modelResult.errors());
            warnings.addAll(modelResult.warnings());
        }

        validateDomainRelations(byName, errors);

        return ValidationResult.of(errors, warnings);
    }

    private static void validateDomainRelations(Map<String, DomainModel> byName, List<ValidationError> errors) {
        Map<String, Map<String, String>> claimed = new LinkedHashMap<>();
        for (DomainModel m : byName.values()) {
            Map<String, String> names = new LinkedHashMap<>();
            for (Property p : m.properties()) {
                names.putIfAbsent(p.name().toLowerCase(Locale.ROOT), "property '" + p.name() + "'");
            }
            claimed.put(m.name(), names);
        }
        for (DomainModel m : byName.values()) {
            for (Property p : m.properties()) {
                PropertyRelation rel = p.relation();
                if (rel == null || !p.isModelReference()) continue;
                DomainModel target = byName.get(p.referenceModelName());
                if (target == null) {
                    errors.add(new ValidationError(m.name() + "." + p.name(), "unknownRelationTarget", p.referenceModelName(),
                            "Property '" + m.name() + "." + p.name() + "' references unknown model '#" + p.referenceModelName() + "'."));
                    continue;
                }
                if (rel.as() != null || rel.inverse() != null) {
                    long keyCount = target.properties().stream().filter(Property::key).count();
                    if (keyCount != 1) {
                        errors.add(new ValidationError(m.name() + "." + p.name(), "relationTargetKey", target.name(),
                                "Relation target model '" + target.name() + "' must declare exactly one key property (found " + keyCount + ")."));
                    }
                }
                if (rel.as() != null && PropertyRelation.isValidName(rel.as())) {
                    String lower = rel.as().toLowerCase(Locale.ROOT);
                    String prev = claimed.get(m.name()).putIfAbsent(lower, "relation '" + m.name() + "." + p.name() + ".as'");
                    if (prev != null) {
                        errors.add(new ValidationError(m.name() + "." + p.name(), "relationNameCollision", rel.as(),
                                "Relation name '" + rel.as() + "' on '" + m.name() + "' collides with " + prev + "."));
                    }
                }
                if (rel.inverse() != null && PropertyRelation.isValidName(rel.inverse())) {
                    String lower = rel.inverse().toLowerCase(Locale.ROOT);
                    String prev = claimed.get(target.name()).putIfAbsent(lower, "inverse relation from '" + m.name() + "." + p.name() + "'");
                    if (prev != null) {
                        errors.add(new ValidationError(m.name() + "." + p.name(), "relationNameCollision", rel.inverse(),
                                "Inverse relation name '" + rel.inverse() + "' on '" + target.name() + "' collides with " + prev + "."));
                    }
                }
            }
        }
    }

    private static void checkFormat(String kind, String value, List<ValidationError> errors) {
        if (value != null && value.isBlank()) {
            errors.add(new ValidationError("defaults.formats." + kind, "pattern",
                    "defaults.formats." + kind + " must be a non-empty format string."));
        }
    }

    /**
     * Validates a domain model definition and throws a {@link DrefValidationException} when it is invalid.
     */
    public static void validateModelOrThrow(DomainModel model) {
        ValidationResult result = validateModel(model);
        throwIfInvalid(result);
    }

    /**
     * Validates a record instance map against a domain model.
     */
    public static ValidationResult validateInstance(Map<String, Object> data, DomainModel model) {
        return validateInstance(data, model, (Formats) null);
    }

    /**
     * Validates a record instance map against a domain model. Invokes {@code onInvalid}
     * with the failed result when validation does not pass (the result is still returned).
     */
    public static ValidationResult validateInstance(Map<String, Object> data, DomainModel model, Consumer<ValidationResult> onInvalid) {
        ValidationResult result = validateInstance(data, model);
        if (!result.isValid()) {
            onInvalid.accept(result);
        }
        return result;
    }

    /**
     * Validates a record instance map against a domain model, throwing a
     * {@link DrefValidationException} when validation does not pass.
     */
    public static void validateInstanceOrThrow(Map<String, Object> data, DomainModel model) {
        throwIfInvalid(validateInstance(data, model));
    }

    /**
     * Validates a POJO instance against a domain model by introspecting its
     * getters ({@code getX()}/{@code isX()} and record accessors) and matching
     * the values against the model properties. Maps are handled through the
     * map overload.
     */
    public static ValidationResult validateInstance(Object instance, DomainModel model) {
        if (instance == null) {
            return ValidationResult.invalid(List.of(
                    new ValidationError(model.name(), "required", null, "Instance cannot be null.")));
        }
        if (instance instanceof Map<?, ?> raw) {
            Map<String, Object> data = new HashMap<>();
            raw.forEach((k, v) -> data.put(String.valueOf(k), v));
            return validateInstance(data, model);
        }

        Map<String, Object> values = readPojoValues(instance);
        return validateInstance(values, model);
    }

    /**
     * Validates a POJO instance against a domain model by introspection. Invokes
     * {@code onInvalid} with the failed result when validation does not pass.
     */
    public static ValidationResult validateInstance(Object instance, DomainModel model, Consumer<ValidationResult> onInvalid) {
        ValidationResult result = validateInstance(instance, model);
        if (!result.isValid()) {
            onInvalid.accept(result);
        }
        return result;
    }

    /**
     * Validates a POJO instance against a domain model by introspection, throwing
     * a {@link DrefValidationException} when validation does not pass.
     */
    public static void validateInstanceOrThrow(Object instance, DomainModel model) {
        throwIfInvalid(validateInstance(instance, model));
    }

    /**
     * Validates a record instance map written by a specific principal
     * ({@code client}, {@code internal} or {@code external}). Runs the full
     * authority-agnostic instance validation (see {@link #validateInstance(Map, DomainModel)}),
     * then additionally fails every property present in the payload whose effective
     * authority (its own {@link Property#authority()}, falling back to the model's)
     * does not match {@code writer}. Properties the payload does not set are
     * unrestricted; a {@code null} writer skips the authority check.
     */
    public static ValidationResult validateWrite(Map<String, Object> data, DomainModel model, ModelAuthority writer) {
        return validateWrite(data, null, model, null, writer, true);
    }

    /**
     * Validates a create or update write with domain formats and optional {@code previous} state.
     * When {@code previous} is non-null, {@code authority} and {@code immutable} are checked only on
     * properties added, removed, or whose value differs from {@code previous}.
     */
    public static ValidationResult validateWrite(Map<String, Object> data, Map<String, Object> previous,
                                                 DomainModel model, Formats formats, ModelAuthority writer) {
        return validateWrite(data, previous, model, formats, writer, true);
    }

    /**
     * Validates a create or update write. When {@code requireUnowned} is {@code false} (and
     * {@code writer} is non-null), {@code required} checks are omitted for properties whose
     * effective authority differs from {@code writer} (useful for validating gateway request bodies
     * where an internal handler supplies internal-owned required fields before persisting).
     */
    public static ValidationResult validateWrite(Map<String, Object> data, Map<String, Object> previous,
                                                 DomainModel model, Formats formats, ModelAuthority writer,
                                                 boolean requireUnowned) {
        if (data == null) {
            return ValidationResult.invalid(List.of(new ValidationError(model.name(), "required", null, "Instance data map cannot be null.")));
        }
        ValidationResult base = validateInstanceInternal(data, model, formats, requireUnowned ? null : writer);
        if (writer == null && previous == null) {
            return base;
        }
        List<ValidationError> errors = new ArrayList<>(base.errors());
        List<ValidationError> warnings = new ArrayList<>(base.warnings());
        if (writer != null) {
            checkWriteAuthority(data, previous, model, writer, errors);
        }
        if (previous != null) {
            checkImmutable(data, previous, model, errors);
        }
        return ValidationResult.of(errors, warnings);
    }

    /**
     * Validates a record instance map written by a specific principal, invoking
     * {@code onInvalid} with the failed result when validation does not pass.
     */
    public static ValidationResult validateWrite(Map<String, Object> data, DomainModel model, ModelAuthority writer, Consumer<ValidationResult> onInvalid) {
        ValidationResult result = validateWrite(data, model, writer);
        if (!result.isValid()) {
            onInvalid.accept(result);
        }
        return result;
    }

    /**
     * Validates a record instance map written by a specific principal, throwing a
     * {@link DrefValidationException} when validation does not pass.
     */
    public static void validateWriteOrThrow(Map<String, Object> data, DomainModel model, ModelAuthority writer) {
        throwIfInvalid(validateWrite(data, model, writer));
    }

    /**
     * Validates a POJO (or map) instance written by a specific principal. Maps are
     * handled through the map overload; POJOs are introspected by getters.
     */
    public static ValidationResult validateWrite(Object instance, DomainModel model, ModelAuthority writer) {
        if (instance == null) {
            return ValidationResult.invalid(List.of(
                    new ValidationError(model.name(), "required", null, "Instance cannot be null.")));
        }
        if (instance instanceof Map<?, ?> raw) {
            Map<String, Object> data = new HashMap<>();
            raw.forEach((k, v) -> data.put(String.valueOf(k), v));
            return validateWrite(data, model, writer);
        }
        Map<String, Object> values = readPojoValues(instance);
        ValidationResult base = validateInstance(instance, model);
        if (writer == null) {
            return base;
        }
        List<ValidationError> errors = new ArrayList<>(base.errors());
        List<ValidationError> warnings = new ArrayList<>(base.warnings());
        checkWriteAuthority(values, model, writer, errors);
        return ValidationResult.of(errors, warnings);
    }

    /**
     * Validates a POJO instance written by a specific principal, invoking
     * {@code onInvalid} with the failed result when validation does not pass.
     */
    public static ValidationResult validateWrite(Object instance, DomainModel model, ModelAuthority writer, Consumer<ValidationResult> onInvalid) {
        ValidationResult result = validateWrite(instance, model, writer);
        if (!result.isValid()) {
            onInvalid.accept(result);
        }
        return result;
    }

    /**
     * Validates a POJO instance written by a specific principal, throwing a
     * {@link DrefValidationException} when validation does not pass.
     */
    public static void validateWriteOrThrow(Object instance, DomainModel model, ModelAuthority writer) {
        throwIfInvalid(validateWrite(instance, model, writer));
    }

    private static ModelAuthority effectiveAuthority(Property property, DomainModel model) {
        ModelAuthority effective = property.authority() != null ? property.authority() : model.authority();
        return effective != null ? effective : ModelAuthority.INTERNAL;
    }

    private static void checkWriteAuthority(Map<String, Object> data, DomainModel model, ModelAuthority writer, List<ValidationError> errors) {
        checkWriteAuthority(data, null, model, writer, errors);
    }

    private static void checkWriteAuthority(Map<String, Object> data, Map<String, Object> previous,
                                            DomainModel model, ModelAuthority writer, List<ValidationError> errors) {
        for (Property property : model.properties()) {
            String name = property.name();
            if (previous == null) {
                if (!data.containsKey(name)) {
                    continue;
                }
            } else if (valuesEqual(previous.get(name), data.get(name))) {
                continue;
            }
            ModelAuthority effective = effectiveAuthority(property, model);
            if (effective != writer) {
                errors.add(new ValidationError(name, "authority",
                        "Property '" + name + "' is " + effective.getValue()
                                + "-authored and cannot be written by '" + writer.getValue() + "'."));
            }
        }
    }

    private static void checkImmutable(Map<String, Object> data, Map<String, Object> previous,
                                       DomainModel model, List<ValidationError> errors) {
        for (Property property : model.properties()) {
            if (!property.isImmutable()) continue;
            String name = property.name();
            if (!valuesEqual(previous.get(name), data.get(name))) {
                errors.add(new ValidationError(name, "immutable",
                        "Property '" + name + "' is immutable and cannot be modified."));
            }
        }
    }

    static boolean valuesEqual(Object a, Object b) {
        if (a == b) return true;
        if (a == null || b == null) return false;
        if (a instanceof Number na && b instanceof Number nb) {
            try {
                java.math.BigDecimal da = toBigDecimal(na);
                java.math.BigDecimal db = toBigDecimal(nb);
                return da.compareTo(db) == 0;
            } catch (NumberFormatException ignored) {
                return Double.compare(na.doubleValue(), nb.doubleValue()) == 0;
            }
        }
        if (a instanceof List<?> la && b instanceof List<?> lb) {
            if (la.size() != lb.size()) return false;
            for (int i = 0; i < la.size(); i++) {
                if (!valuesEqual(la.get(i), lb.get(i))) return false;
            }
            return true;
        }
        if (a instanceof Map<?, ?> ma && b instanceof Map<?, ?> mb) {
            if (ma.size() != mb.size()) return false;
            for (Map.Entry<?, ?> e : ma.entrySet()) {
                if (!mb.containsKey(e.getKey()) || !valuesEqual(e.getValue(), mb.get(e.getKey()))) return false;
            }
            return true;
        }
        return Objects.equals(a, b);
    }

    private static java.math.BigDecimal toBigDecimal(Number n) {
        if (n instanceof java.math.BigDecimal bd) return bd;
        if (n instanceof java.math.BigInteger bi) return new java.math.BigDecimal(bi);
        if (n instanceof Byte || n instanceof Short || n instanceof Integer || n instanceof Long) {
            return java.math.BigDecimal.valueOf(n.longValue());
        }
        return java.math.BigDecimal.valueOf(n.doubleValue());
    }

    /**
     * Validates a POJO instance whose class is annotated with {@link dev.dref.annotation.Model},
     * {@link dev.dref.annotation.Property} and the rule annotations. The model is derived
     * from the class with {@link DrefModel#build(Class)} and the instance
     * validated in a single call.
     */
    public static ValidationResult validateInstance(Object annotatedInstance) {
        if (annotatedInstance == null) {
            throw new IllegalArgumentException("annotatedInstance must not be null.");
        }
        DomainModel model = DrefModel.build(annotatedInstance.getClass());
        return validateInstance(annotatedInstance, model);
    }

    /**
     * Validates an annotated POJO instance, invoking {@code onInvalid} with the
     * failed result when validation does not pass.
     */
    public static ValidationResult validateInstance(Object annotatedInstance, Consumer<ValidationResult> onInvalid) {
        ValidationResult result = validateInstance(annotatedInstance);
        if (!result.isValid()) {
            onInvalid.accept(result);
        }
        return result;
    }

    /**
     * Validates an annotated POJO instance, throwing a {@link DrefValidationException}
     * when validation does not pass.
     */
    public static void validateInstanceOrThrow(Object annotatedInstance) {
        throwIfInvalid(validateInstance(annotatedInstance));
    }

    /**
     * Validates a record instance map against a domain model, additionally checking
     * that any temporal values match the domain's {@link Formats} for that field type:
     * {@code String} values of token/ISO formats are lexically checked, whole-number
     * epoch values are allowed for the {@code epoch} and {@code epochMillis} named
     * formats, and a wrong form is reported.
     */
    private record SchemaKey(DomainModel model, Formats formats, ModelAuthority requiredOnlyFor) {}
    private static final Map<SchemaKey, dev.regl.Schema> SCHEMA_CACHE = new java.util.concurrent.ConcurrentHashMap<>();

    private static dev.regl.Schema getReglSchema(DomainModel model, Formats domainFormats, ModelAuthority requiredOnlyFor) {
        return SCHEMA_CACHE.computeIfAbsent(new SchemaKey(model, domainFormats, requiredOnlyFor), key -> {
            DomainModel m = key.model();
            Formats formats = key.formats();
            ModelAuthority reqWriter = key.requiredOnlyFor();
            dev.regl.Schema schema = dev.regl.Schema.create();
            for (Property p : m.properties()) {
                boolean enforceRequired = p.required() && (reqWriter == null || effectiveAuthority(p, m) == reqWriter);
                schema = withField(schema, p, reglFieldFor(p, formats, enforceRequired), enforceRequired);
            }
            return schema;
        });
    }

    public static ValidationResult validateInstance(Map<String, Object> data, DomainModel model, Formats domainFormats) {
        return validateInstanceInternal(data, model, domainFormats, null);
    }

    private static ValidationResult validateInstanceInternal(Map<String, Object> data, DomainModel model,
                                                             Formats domainFormats, ModelAuthority requiredOnlyFor) {
        if (data == null) {
            return ValidationResult.invalid(List.of(new ValidationError(model.name(), "required", null, "Instance data map cannot be null.")));
        }

        List<ValidationError> errors = new ArrayList<>();
        List<ValidationError> warnings = new ArrayList<>();

        // Delegate 100% of field-level rule validation (including cross-field refs, types, and temporal formats) to regl
        dev.regl.Schema reglSchema = getReglSchema(model, domainFormats, requiredOnlyFor);
        dev.regl.DocumentResult reglResult = reglSchema.validate(data);
        for (dev.regl.DocumentFinding finding : reglResult.errors()) {
            errors.add(new ValidationError(finding.path(), finding.kind().name(), null, finding.message()));
        }
        for (dev.regl.DocumentFinding finding : reglResult.warnings()) {
            warnings.add(new ValidationError(finding.path(), finding.kind().name(), null, finding.message()));
        }

        return ValidationResult.of(errors, warnings);
    }

    /**
     * Validates a POJO instance against a domain model with domain formats. When
     * the value is a temporal {@link String} its lexical format is checked against
     * the {@link Formats} declared by the domain for that field type.
     */
    public static ValidationResult validateInstance(Object instance, DomainModel model, Formats domainFormats) {
        if (instance == null) {
            return ValidationResult.invalid(List.of(
                    new ValidationError(model.name(), "required", null, "Instance cannot be null.")));
        }
        if (instance instanceof Map<?, ?> raw) {
            Map<String, Object> map = new HashMap<>();
            raw.forEach((k, v) -> map.put(String.valueOf(k), v));
            return validateInstance(map, model, domainFormats);
        }

        Map<String, Object> values = readPojoValues(instance);
        return validateInstance(values, model, domainFormats);
    }

    /**
     * A property's regl target type together with the rules regl should carry for it: on
     * its value, or on each element of a list ({@code rules}), and on the list itself
     * ({@code listRules}, such as {@code range} and {@code unique}).
     */
    private record Fixed(TargetType type, List<Rule> rules, List<Rule> listRules) {}

    /** Adds a property's regl fields to a schema: the value's, or a list's and its elements'. */
    private static dev.regl.Schema withField(dev.regl.Schema schema, Property p, Fixed fixed, boolean enforceRequired) {
        if (!p.list()) {
            return schema.field(p.name(), dev.regl.Field.of(fixed.type(), fixed.rules()));
        }
        List<Rule> listRules = new ArrayList<>();
        if (enforceRequired) {
            listRules.add(new Rule(RuleType.NOT_NULL));
        }
        listRules.addAll(fixed.listRules());
        return schema.field(p.name() + ".*", dev.regl.Field.of(fixed.type(), fixed.rules()))
                .field(p.name(), dev.regl.Field.of(TargetType.LIST, listRules));
    }

    private static dev.regl.Schema withField(dev.regl.Schema schema, Property p, Fixed fixed) {
        return withField(schema, p, fixed, p.required());
    }

    private static Fixed reglFieldFor(Property p, Formats formats) {
        return reglFieldFor(p, formats, p.required());
    }

    /**
     * Translates one DRef property into the regl field it becomes: required becomes
     * {@code notNull}, the property's own rules are carried across unchanged (a list's
     * {@code range} and {@code unique} onto the list, the others onto each element), and a
     * temporal property gains whatever the declared domain format implies.
     *
     * <p>Instance validation and single-property validation must agree, so both call
     * this rather than deriving the type separately. They did once, and only one of
     * the two copies got corrected when regl moved the epoch rules to DATETIME.
     */
    private static Fixed reglFieldFor(Property p, Formats formats, boolean enforceRequired) {
        List<Rule> rules = new ArrayList<>();
        List<Rule> listRules = new ArrayList<>();
        if (enforceRequired) {
            rules.add(new Rule(RuleType.NOT_NULL, null));
        }
        for (Rule rule : p.rules()) {
            (p.list() && isListRule(rule) ? listRules : rules).add(rule);
        }

        TargetType type = valueType(p, formats);
        if (type == TargetType.DATETIME) {
            rules.add(new Rule(Formats.EPOCH_MILLIS.equalsIgnoreCase(formats.forType(p.type()))
                    ? RuleType.EPOCH_MILLIS : RuleType.EPOCH));
        } else if (formats != null && isTemporal(p.type())) {
            String fmt = formats.forType(p.type());
            if (Formats.ISO_8601.equalsIgnoreCase(fmt)) {
                switch (p.type()) {
                    case DATE -> rules.add(new Rule(RuleType.ISO_DATE));
                    case TIME -> rules.add(new Rule(RuleType.ISO_TIME));
                    default -> rules.add(new Rule(RuleType.ISO_DATE_TIME));
                }
            } else if (fmt != null && !fmt.isBlank()) {
                rules.add(new Rule(RuleType.DATE_FORMAT, fmt));
            }
        }
        return new Fixed(type, rules, listRules);
    }

    /**
     * The regl type of a property's value (of each element, on a list): the type its rules
     * must target. An epoch field is an instant, not a bare number: epoch and epochMillis
     * target DATETIME, which admits a whole number, so declaring NUMBER here would make
     * {@code Field.of} reject the rule.
     */
    private static TargetType valueType(Property p, Formats formats) {
        if (formats != null && isTemporal(p.type())) {
            String fmt = formats.forType(p.type());
            if (Formats.EPOCH_MILLIS.equalsIgnoreCase(fmt) || Formats.EPOCH.equalsIgnoreCase(fmt)) {
                return TargetType.DATETIME;
            }
        }
        return switch (p.type()) {
            case STRING, DATE, DATETIME, TIME -> TargetType.STRING;
            case NUMBER -> TargetType.NUMBER;
            case INTEGER -> TargetType.INTEGER;
            case BOOLEAN -> TargetType.BOOLEAN;
            case INFERRED -> TargetType.ANY;
        };
    }

    private static boolean isTemporal(FieldType type) {
        return type == FieldType.DATE || type == FieldType.DATETIME || type == FieldType.TIME;
    }

    private static void throwIfInvalid(ValidationResult result) {
        if (!result.isValid()) {
            throw new DrefValidationException(result);
        }
    }

    private static Map<String, Object> readPojoValues(Object instance) {
        Map<String, Object> values = new LinkedHashMap<>();
        Class<?> type = instance.getClass();

        for (Method method : type.getMethods()) {
            if (Modifier.isStatic(method.getModifiers())
                    || method.getParameterCount() != 0
                    || method.getReturnType() == void.class) {
                continue;
            }
            String key = beanName(method, type);
            if (key == null) {
                continue;
            }
            try {
                if (!method.canAccess(instance)) {
                    method.setAccessible(true);
                }
                values.put(key, method.invoke(instance));
            } catch (Exception e) {
                throw new IllegalArgumentException(
                        "Cannot read getter '" + method.getName() + "' on " + type.getName() + ".", e);
            }
        }

        // Public fields as a fallback for members without a getter.
        for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
            for (Field field : c.getDeclaredFields()) {
                if (Modifier.isStatic(field.getModifiers()) || !Modifier.isPublic(field.getModifiers())) {
                    continue;
                }
                if (values.containsKey(field.getName())) {
                    continue;
                }
                try {
                    values.put(field.getName(), field.get(instance));
                } catch (Exception e) {
                    throw new IllegalArgumentException(
                            "Cannot read field '" + field.getName() + "' on " + type.getName() + ".", e);
                }
            }
        }

        applyPropertyRenames(type, values);
        return values;
    }

    /**
     * When a member declares {@code @Property(name = "...")} that renames the
     * property, expose the introspected value under the annotated (model)
     * property name as well.
     */
    private static void applyPropertyRenames(Class<?> type, Map<String, Object> values) {
        for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
            for (Field field : c.getDeclaredFields()) {
                renameAlias(values, field.getAnnotation(dev.dref.annotation.Property.class), field.getName());
            }
        }
        for (Method method : type.getMethods()) {
            String bean = beanName(method, type);
            if (bean != null) {
                renameAlias(values, method.getAnnotation(dev.dref.annotation.Property.class), bean);
            }
        }
    }

    private static void renameAlias(Map<String, Object> values, dev.dref.annotation.Property property, String beanKey) {
        if (property == null || property.name().isBlank() || property.name().equals(beanKey)) {
            return;
        }
        if (values.containsKey(beanKey)) {
            values.put(property.name(), values.get(beanKey));
        }
    }

    private static String beanName(Method method, Class<?> type) {
        String name = method.getName();
        if (name.startsWith("get")
                && name.length() > 3
                && Character.isUpperCase(name.charAt(3))) {
            return decapitalize(name.substring(3));
        }
        if (name.startsWith("is")
                && name.length() > 2
                && Character.isUpperCase(name.charAt(2))
                && (method.getReturnType() == boolean.class || method.getReturnType() == Boolean.class)) {
            return decapitalize(name.substring(2));
        }
        if (type.isRecord() && method.getDeclaringClass() == type) {
            for (var component : type.getRecordComponents()) {
                if (component.getName().equals(name) && component.getAccessor().equals(method)) {
                    return name;
                }
            }
        }
        return null;
    }

    private static String decapitalize(String s) {
        return s.isEmpty() ? s : Character.toLowerCase(s.charAt(0)) + s.substring(1);
    }

    /**
     * Validates a single property value against property rules.
     * Delegates all rule evaluation to regl.
     */
    public static ValidationResult validateProperty(Object value, Property property) {
        return validateProperty(value, property, null);
    }

    /**
     * As {@link #validateProperty(Object, Property)}, but domain-format aware: temporal
     * properties whose domain declares an epoch format accept whole {@link Number} values.
     */
    public static ValidationResult validateProperty(Object value, Property property, Formats domainFormats) {
        List<ValidationError> errors = new ArrayList<>();
        List<ValidationError> warnings = new ArrayList<>();
        String field = property.name();

        dev.regl.Schema schema = withField(dev.regl.Schema.create(), property, reglFieldFor(property, domainFormats));

        Map<String, Object> doc = Map.of(field, value != null ? value : new Object() {
            @Override public String toString() { return "null"; }
        });
        if (value == null) {
            doc = new HashMap<>();
            doc.put(field, null);
        }
        dev.regl.DocumentResult reglResult = schema.validate(doc);
        for (dev.regl.DocumentFinding f : reglResult.errors()) {
            errors.add(new ValidationError(f.path(), f.kind().name(), null, f.message()));
        }
        for (dev.regl.DocumentFinding f : reglResult.warnings()) {
            warnings.add(new ValidationError(f.path(), f.kind().name(), null, f.message()));
        }

        return ValidationResult.of(errors, warnings);
    }

    /**
     * Validates a single property value, throwing a {@link DrefValidationException}
     * when validation does not pass.
     */
    public static void validatePropertyOrThrow(Object value, Property property) {
        throwIfInvalid(validateProperty(value, property));
    }
}