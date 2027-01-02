package dev.dref;

import dev.regl.Rule;
import dev.regl.RuleEvaluators;
import dev.regl.RuleType;
import dev.regl.TargetType;
import dev.regl.ParameterType;
import dev.regl.ValidationResult;
import dev.regl.ValidationError;

import java.util.*;
import java.util.function.Consumer;
import java.util.regex.Pattern;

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
     * {@code param} (the rule does not take its parameter, such as {@code 2.5} for
     * {@code maxLength}), {@code rulePattern} (a {@code pattern} that is not a regular
     * expression).
     *
     * <p>What is said of an embedded value inside a {@code display} or a mapping's {@code to}
     * ({@code address.city}) is checked when the model of the value is there: in a domain, or
     * given with {@link Property#embedded(String, DomainModel)}.
     */
    public static ValidationResult validateModel(DomainModel model, Formats formats) {
        List<ValidationError> errors = new ArrayList<>();

        if (model.name() == null || !MODEL_NAME_PATTERN.matcher(model.name()).matches()) {
            errors.add(new ValidationError("name", "pattern", null, "Model name must be PascalCase alphanumeric (e.g. 'Customer', 'PaymentIntent')."));
        }

        if (model.scope() != null && !SCOPE_NAME_PATTERN.matcher(model.scope()).matches()) {
            errors.add(new ValidationError("scope", "pattern", null, "Model scope must be a lowercase kebab-case scope identifier (e.g. 'catalog', 'orders')."));
        }

        if (!Values.isBlank(model.ttl()) && !DrefDuration.isValid(model.ttl())) {
            errors.add(new ValidationError("ttl", "pattern", model.ttl(),
                    "Model ttl must be a positive integer followed by s, m, h, d, M, or y (e.g. '30d', '24h')."));
        }

        if (model.count() != null && model.count().max() != null && model.count().max() < 0) {
            errors.add(new ValidationError("count", "range", null,
                    "Model count.max must be non-negative."));
        }

        // Nothing of such a model is stored, so its records need no key that is.
        boolean wholeEphemeral = model.isEphemeral()
                && model.properties().stream().allMatch(prop -> prop.effectiveEphemeral(model));
        Set<String> propertyNames = new HashSet<>();
        for (Property prop : model.properties()) {
            if (!propertyNames.add(prop.name())) {
                errors.add(new ValidationError(prop.name(), "duplicateProperty", null, "Duplicate property name in model: " + prop.name()));
            }
            if (prop.key() && prop.isEmbeddedValue()) {
                errors.add(new ValidationError(prop.name(), "embeddedValueKey", prop.embeddedModelName(),
                        "Property '" + prop.name() + "' holds an embedded value and cannot be a key."));
            }
            if (prop.key() && prop.effectiveEphemeral(model) && !wholeEphemeral) {
                errors.add(new ValidationError(prop.name(), "ephemeralKey", null,
                        "Property '" + prop.name() + "' is ephemeral and cannot be the key of model '" + model.name()
                                + "', which is stored."));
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

        if (!Values.isBlank(model.display())) {
            if (!DrefDisplay.hasValidSyntax(model.display())) {
                errors.add(new ValidationError("display", "pattern", model.display(),
                        "Model display template has unbalanced or empty braces: " + model.display()));
            } else {
                for (String ref : DrefDisplay.referencedProperties(model.display())) {
                    PropertyPath path = PropertyPath.of(model, ref);
                    if (path.isFound() && path.property().isEmbeddedValue()) {
                        errors.add(new ValidationError("display", "embeddedValueDisplay", ref,
                                "Model display references '" + ref + "', an embedded value: name a property inside it."));
                    } else if (!path.isFound() && !path.open()) {
                        errors.add(new ValidationError("display", "unknownDisplayProperty", ref,
                                "Model display references unknown property '" + ref + "'."));
                    }
                }
            }
        }

        for (Property prop : model.properties()) {
            for (Rule c : prop.rules()) {
                errors.addAll(ruleErrors(c, prop, formats));
                ValidationError refError = fieldRefError(c, prop, model);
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
                PropertyPath path = PropertyPath.of(model, target);
                if (!path.isFound() && !path.open()) {
                    errors.add(new ValidationError("mapsFrom." + mapping.name(), "unknownMappingTarget", target,
                            "Mapping '" + mapping.name() + "' targets unknown property '" + target + "' on model '" + model.name() + "'."));
                }
            }
        }

        return ValidationResult.of(errors);
    }

    /**
     * Why {@code rule} cannot run on {@code prop}'s values, none when it runs: the
     * same checks regl makes when it validates a value, made without one, so a domain that
     * validates never fails on a rule later.
     */
    private static List<ValidationError> ruleErrors(Rule rule, Property prop, Formats formats) {
        String code = rule.code();
        try {
            RuleEvaluators.require(code);
        } catch (IllegalArgumentException e) {
            return List.of(new ValidationError(prop.name(), "unknownRule", code, e.getMessage()));
        }
        List<ValidationError> errors = new ArrayList<>();
        String wrongType = wrongType(rule, prop, formats);
        if (wrongType != null) {
            errors.add(new ValidationError(prop.name(), "ruleType", code, wrongType));
        }
        String problem = RuleParameters.problem(code, rule.value());
        if (problem != null) {
            errors.add(new ValidationError(prop.name(), "param", code, "Rule '" + code + "' " + problem + "."));
        }
        if (errors.isEmpty() && rule.isType(RuleType.PATTERN) && RuleParameters.sibling(rule.value()) == null) {
            String wrongPattern = RuleParameters.problemOfPattern((String) rule.value());
            if (wrongPattern != null) {
                errors.add(new ValidationError(prop.name(), "rulePattern", code, wrongPattern));
            }
        }
        return errors;
    }

    /** Why a rule targets another type than the property's values, or {@code null} when it fits, or nobody can tell. */
    private static String wrongType(Rule rule, Property prop, Formats formats) {
        if (RecordCheck.isListRule(rule) && prop.list()) return null;
        if (prop.isEmbeddedValue()) {
            return rule.isType(RuleType.NOT_NULL) ? null
                    : "Field holds an embedded '" + DrefDomain.EMBEDDED_VALUE_PREFIX + prop.embeddedModelName()
                            + "' but rule '" + rule.code() + "' targets " + RuleEvaluators.require(rule.code()).targetType() + ".";
        }
        if (prop.type() == FieldType.INFERRED) return null;
        try {
            dev.regl.Field.of(valueType(prop, formats), List.of(RuleParameters.forItsType(rule)));
            return null;
        } catch (IllegalArgumentException e) {
            return e.getMessage();
        }
    }

    /**
     * Validates a cross-field reference parameter ("$fieldName"): the target
     * must name another property of the same model (never the constrained
     * property itself) whose field type is compatible with the rule's
     * parameter type. Returns the error to report, or {@code null} when the
     * reference is valid (or the rule carries no reference).
     */
    private static ValidationError fieldRefError(Rule c, Property prop, DomainModel model) {
        // regl renamed a rule's parameter accessor param() -> value() when it
        // settled that the argument and the document value are different things.
        String target = RuleParameters.sibling(c.value());
        if (target == null) {
            return null;
        }
        if (target.isEmpty()) {
            return new ValidationError(prop.name(), "fieldRef",
                    "Rule '" + c.code() + "' on '" + prop.name() + "' has an empty field reference.");
        }
        if (target.equals(prop.name())) {
            return new ValidationError(prop.name(), "selfFieldRef",
                    "Rule '" + c.code() + "' on '" + prop.name() + "' must not reference the property itself.");
        }
        Property sibling = model.property(target);
        if (sibling == null) {
            return new ValidationError(prop.name(), "unknownFieldRef",
                    "Rule '" + c.code() + "' on '" + prop.name() + "' references unknown property '" + target + "'.");
        }
        RuleType builtIn = RuleType.fromCodeOrNull(c.code());
        if (builtIn == null) {
            return null; // custom rule: its parameter type is not known here
        }
        ParameterType expected = builtIn.parameterType();
        FieldType fitting = expected == ParameterType.NUMBER ? FieldType.NUMBER : FieldType.STRING;
        boolean typeUnknown = sibling.type() == FieldType.INFERRED && !sibling.isEmbeddedValue();
        if (sibling.list() || (sibling.type() != fitting && !typeUnknown)) {
            String kind = sibling.isEmbeddedValue() ? "an embedded value" : "a " + sibling.type();
            return new ValidationError(prop.name(), "fieldRefType",
                    "Rule '" + c.code() + "' expects a " + expected + " parameter, but property '" + target + "' is "
                            + (sibling.list() ? "a list" : kind) + ".");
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
     * Validates a full Domain Document: its configuration (name, default formats, field types),
     * duplicate scope names, duplicate model names (domain-wide), each model, that
     * each model's optional scope reference targets a declared scope, every
     * embedded mapping definition, and what the models say of one another: references,
     * relations and embedded values. It warns about the attributes DRef does not have
     * ({@code unknownAttribute}) in the document the domain was read from.
     */
    public static ValidationResult validateDomain(DrefDomain domain) {
        List<ValidationError> errors = new ArrayList<>();
        List<ValidationError> warnings = new ArrayList<>(domain.unknownAttributes());

        if (Values.isBlank(domain.name())) {
            errors.add(new ValidationError("name", "required", null, "Domain document must have a name."));
        }
        checkExtensions("extensions", domain.extensions(), errors);

        Formats formats = domain.formats();
        checkFormat("date", formats.date(), errors);
        checkFormat("time", formats.time(), errors);
        checkFormat("dateTime", formats.dateTime(), errors);
        checkFieldTypes(domain.fieldTypes(), errors);

        Set<String> scopeNames = new HashSet<>();
        for (DomainScope scope : domain.scopes()) {
            if (!scopeNames.add(scope.name())) {
                errors.add(new ValidationError("scopes[" + scope.name() + "]", "duplicateScope", null, "Duplicate scope name: " + scope.name()));
            }
        }

        // The first model of a name is the one meant wherever the name is used.
        Map<String, DomainModel> byName = new LinkedHashMap<>();
        Set<String> held = new HashSet<>();
        for (DomainModel model : domain.models()) {
            if (model.name() != null) byName.putIfAbsent(model.name(), model);
            for (Property p : model.properties()) {
                if (p.isEmbeddedValue()) held.add(p.embeddedModelName());
            }
        }
        EmbeddedValues values = new EmbeddedValues(byName);
        Set<String> modelNames = new HashSet<>();
        for (DomainModel model : domain.models()) {
            if (model.name() != null && !modelNames.add(model.name())) {
                errors.add(new ValidationError(model.name(), "duplicateModel", null, "Duplicate model name within domain: " + model.name()));
            }
            if (model.scope() != null && !scopeNames.contains(model.scope())) {
                errors.add(new ValidationError(model.name(), "unknownScope", null, "Model '" + model.name() + "' references unknown scope '" + model.scope() + "'."));
            }
            ValidationResult modelResult = validateModel(model, formats);
            errors.addAll(modelResult.errors());
            warnings.addAll(modelResult.warnings());
            checkInDomain(model, byName, values, errors);
            if (held.contains(model.name()) && model.classify() == ModelType.VALUE) {
                checkHeldValue(model, errors);
            }
        }

        validateDomainRelations(byName, errors);

        return ValidationResult.of(errors, warnings);
    }

    /** What a model says that only its domain can tell: its extensions, its references and the values it holds. */
    private static void checkInDomain(DomainModel model, Map<String, DomainModel> byName, EmbeddedValues values,
                                      List<ValidationError> errors) {
        checkExtensions(model.name(), model.extensions(), errors);
        if (values.isTooLarge(model)) {
            errors.add(new ValidationError(model.name(), "embeddedValueTooLarge", null,
                    "Model '" + model.name() + "' has more than " + EmbeddedValues.MAX_PROPERTIES
                            + " properties when each embedded value counts as the properties of its model."));
        }
        for (Property p : model.properties()) {
            String field = model.name() + "." + p.name();
            checkExtensions(field, p.extensions(), errors);
            if (p.isModelReference()) {
                checkReference(field, p.referenceModelName(), byName, errors);
            }
            if (p.isEmbeddedValue()) {
                checkEmbeddedValue(field, model.name(), p.embeddedModelName(), byName, values, errors);
            }
        }
    }

    private static void checkReference(String field, String targetName, Map<String, DomainModel> byName, List<ValidationError> errors) {
        if (!MODEL_NAME_PATTERN.matcher(targetName).matches()) {
            errors.add(new ValidationError(field, "modelReference", targetName,
                    "Property '" + field + "' has an invalid model reference '#" + targetName + "'."));
        } else if (!byName.containsKey(targetName)) {
            errors.add(new ValidationError(field, "unknownModelReference", targetName,
                    "Property '" + field + "' references unknown model '#" + targetName + "' (declare the model in this domain)."));
        }
    }

    private static void checkEmbeddedValue(String field, String holder, String targetName, Map<String, DomainModel> byName,
                                           EmbeddedValues values, List<ValidationError> errors) {
        if (!MODEL_NAME_PATTERN.matcher(targetName).matches()) {
            errors.add(new ValidationError(field, "embeddedValue", targetName,
                    "Property '" + field + "' has an invalid embedded value '@" + targetName + "'."));
            return;
        }
        DomainModel target = byName.get(targetName);
        if (target == null) {
            errors.add(new ValidationError(field, "unknownEmbeddedValue", targetName,
                    "Property '" + field + "' embeds unknown model '@" + targetName + "' (declare the model in this domain)."));
            return;
        }
        if (target.classify() != ModelType.VALUE) {
            errors.add(new ValidationError(field, "embeddedValueNotValue", targetName,
                    "Property '" + field + "' embeds '@" + targetName + "', which is classified as '"
                            + target.classify().getValue() + "': a value has no key, and all its properties are immutable."));
        }
        if (values.leadsBack(holder, targetName)) {
            errors.add(new ValidationError(field, "embeddedValueCycle", targetName,
                    "Property '" + field + "' embeds '@" + targetName + "', which leads back to '" + holder
                            + "': no value can hold itself."));
        }
    }

    /** A value is written and stored with the record that holds it, so it says neither who writes it nor whether it is stored. */
    private static void checkHeldValue(DomainModel value, List<ValidationError> errors) {
        if (value.authorityDeclared()) {
            errors.add(embeddedValueError(value.name(), "embeddedValueAuthority", "authority"));
        }
        if (value.ephemeral() != null) {
            errors.add(embeddedValueError(value.name(), "embeddedValueEphemeral", "ephemeral"));
        }
        for (Property p : value.properties()) {
            if (p.authority() != null) {
                errors.add(embeddedValueError(value.name() + "." + p.name(), "embeddedValueAuthority", "authority"));
            }
            if (p.ephemeral() != null) {
                errors.add(embeddedValueError(value.name() + "." + p.name(), "embeddedValueEphemeral", "ephemeral"));
            }
        }
    }

    private static ValidationError embeddedValueError(String field, String rule, String attribute) {
        return new ValidationError(field, rule, null, "'" + field + "' declares '" + attribute
                + "', which belongs to the property that holds the embedded value.");
    }

    private static void checkExtensions(String field, Map<String, Object> extensions, List<ValidationError> errors) {
        extensions.forEach((key, value) -> {
            if (Extensions.isWellFormed(key, value)) return;
            errors.add(new ValidationError(field, "extensionFormat", key, value instanceof Map<?, ?>
                    ? "Extension '" + key + "' must be named '<owner>.<name>', in lowercase letters, digits and hyphens;"
                            + " names that start with 'dref.' are reserved."
                    : "Extension '" + key + "' must be an object."));
        });
    }

    private static void checkFieldTypes(Map<String, DomainFieldType> fieldTypes, List<ValidationError> errors) {
        fieldTypes.forEach((name, fieldType) -> {
            String field = "defaults.fields." + name;
            if (!DrefDomain.FIELD_TYPE_NAME.matcher(name).matches()) {
                errors.add(new ValidationError(field, "pattern", null,
                        "Domain field type '" + name + "' must have a name of letters, digits and underscores that starts with a letter."));
            }
            if (FieldType.fromLabelOrNull(name) != null) {
                errors.add(new ValidationError(field, "shadowBuiltin", null, "Domain field type '" + name + "' shadows a builtin field type."));
            }
            for (Rule rule : fieldType.rules()) {
                String problem = RuleParameters.problem(rule.code(), rule.value());
                if (problem != null) {
                    errors.add(new ValidationError(field, "param", rule.code(), "Rule '" + rule.code() + "' " + problem + "."));
                }
                if ("".equals(RuleParameters.sibling(rule.value()))) {
                    errors.add(new ValidationError(field, "fieldRef", rule.code(), "Rule '" + rule.code() + "' has an empty field reference."));
                }
            }
        });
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
                if (target == null) continue; // told where the reference itself is checked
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
        if (value != null && Values.isBlank(value)) {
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
     * Validates a record instance map against a domain model (specification §5.3). The
     * {@code field} of an error says where it is: {@code email}, {@code tags[2]},
     * {@code address.city}. Its {@code rule} is the {@code type} of the rule that refuses the
     * value, or one of {@code required}, {@code type}, {@code format} and
     * {@code unknownEmbeddedValue}.
     */
    public static ValidationResult validateInstance(Map<String, Object> data, DomainModel model) {
        return validateInstance(data, model, (Formats) null);
    }

    /**
     * Validates a record instance map against a domain model. Invokes {@code onInvalid}
     * with the failed result when validation does not pass (the result is still returned).
     */
    public static ValidationResult validateInstance(Map<String, Object> data, DomainModel model, Consumer<ValidationResult> onInvalid) {
        return tell(validateInstance(data, model), onInvalid);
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
     * the values against the model properties: an enum constant is its name, and an
     * object that a property holds as an embedded value is read the same way. Maps are
     * handled through the map overload.
     */
    public static ValidationResult validateInstance(Object instance, DomainModel model) {
        return validateInstance(instance, model, (Formats) null);
    }

    /**
     * Validates a POJO instance against a domain model by introspection. Invokes
     * {@code onInvalid} with the failed result when validation does not pass.
     */
    public static ValidationResult validateInstance(Object instance, DomainModel model, Consumer<ValidationResult> onInvalid) {
        return tell(validateInstance(instance, model), onInvalid);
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
     * properties added, removed, or whose value differs from {@code previous}. An embedded value is
     * written whole: when anything in it differs, the property that holds it does.
     */
    public static ValidationResult validateWrite(Map<String, Object> data, Map<String, Object> previous,
                                                 DomainModel model, Formats formats, ModelAuthority writer) {
        return validateWrite(data, previous, model, formats, writer, true);
    }

    /**
     * Validates a create or update write. When {@code requireUnowned} is {@code false} (and
     * {@code writer} is non-null), {@code required} and {@code notNull} are not checked on properties
     * whose effective authority differs from {@code writer} (useful for validating gateway request bodies
     * where an internal handler supplies internal-owned required fields before persisting). A value
     * that is there is checked whole, whoever owns it.
     */
    public static ValidationResult validateWrite(Map<String, Object> data, Map<String, Object> previous,
                                                 DomainModel model, Formats formats, ModelAuthority writer,
                                                 boolean requireUnowned) {
        return check(data, data, previous, model, formats, writer, requireUnowned);
    }

    /**
     * Validates a record instance map written by a specific principal, invoking
     * {@code onInvalid} with the failed result when validation does not pass.
     */
    public static ValidationResult validateWrite(Map<String, Object> data, DomainModel model, ModelAuthority writer, Consumer<ValidationResult> onInvalid) {
        return tell(validateWrite(data, model, writer), onInvalid);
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
        return check(instance, Records.read(instance), null, model, null, writer, true);
    }

    /**
     * Validates a POJO instance written by a specific principal, invoking
     * {@code onInvalid} with the failed result when validation does not pass.
     */
    public static ValidationResult validateWrite(Object instance, DomainModel model, ModelAuthority writer, Consumer<ValidationResult> onInvalid) {
        return tell(validateWrite(instance, model, writer), onInvalid);
    }

    /**
     * Validates a POJO instance written by a specific principal, throwing a
     * {@link DrefValidationException} when validation does not pass.
     */
    public static void validateWriteOrThrow(Object instance, DomainModel model, ModelAuthority writer) {
        throwIfInvalid(validateWrite(instance, model, writer));
    }

    private static ModelAuthority effectiveAuthority(Property property, DomainModel model) {
        return property.authority() != null ? property.authority() : model.authority();
    }

    /**
     * Checks a record, and what a write of it changes.
     *
     * @param given what the caller gave
     * @param data  the record in it, {@code null} when it is none
     */
    private static ValidationResult check(Object given, Map<String, Object> data, Map<String, Object> previous, DomainModel model,
                                          Formats formats, ModelAuthority writer, boolean requireUnowned) {
        RecordCheck check = new RecordCheck(formats);
        if (data == null) {
            check.error(model.name(), "required", given == null ? "Instance cannot be null."
                    : "Instance must be an object, but got " + RecordCheck.describe(given) + ".");
            return check.result();
        }
        Map<String, Object> is = Records.plain(model, data, formats);
        Map<String, Object> was = previous == null ? null : Records.plain(model, previous, formats);
        check.record(model, is, "", property ->
                requireUnowned || writer == null || effectiveAuthority(property, model) == writer);
        for (Property property : model.properties()) {
            String name = property.name();
            boolean written = was == null ? is.containsKey(name) : !Values.equal(is.get(name), was.get(name));
            if (!written) {
                continue;
            }
            ModelAuthority authority = effectiveAuthority(property, model);
            if (writer != null && writer != authority) {
                check.error(name, "authority", "Property '" + name + "' is " + authority.getValue()
                        + "-authored and cannot be written by '" + writer.getValue() + "'.");
            }
            if (previous != null && property.isImmutable()) {
                check.error(name, "immutable", "Property '" + name + "' is immutable and cannot be modified.");
            }
        }
        return check.result();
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
        return tell(validateInstance(annotatedInstance), onInvalid);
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
    public static ValidationResult validateInstance(Map<String, Object> data, DomainModel model, Formats domainFormats) {
        return check(data, data, null, model, domainFormats, null, true);
    }

    /**
     * Validates a POJO instance against a domain model with domain formats. When
     * the value is a temporal {@link String} its lexical format is checked against
     * the {@link Formats} declared by the domain for that field type.
     */
    public static ValidationResult validateInstance(Object instance, DomainModel model, Formats domainFormats) {
        return check(instance, Records.read(instance), null, model, domainFormats, null, true);
    }

    /**
     * The regl type of a property's value (of each element, on a list): the type its rules
     * must target. An epoch field is an instant, not a bare number: epoch and epochMillis
     * target DATETIME, which admits a whole number, so declaring NUMBER here would make
     * {@code Field.of} reject the rule.
     */
    private static TargetType valueType(Property p, Formats formats) {
        if (formats != null && p.type().isTemporal() && Formats.isEpochNamed(formats.forType(p.type()))) {
            return TargetType.DATETIME;
        }
        return switch (p.type()) {
            case STRING, DATE, DATETIME, TIME -> TargetType.STRING;
            case NUMBER -> TargetType.NUMBER;
            case INTEGER -> TargetType.INTEGER;
            case BOOLEAN -> TargetType.BOOLEAN;
            case INFERRED -> TargetType.ANY;
        };
    }

    private static ValidationResult tell(ValidationResult result, Consumer<ValidationResult> onInvalid) {
        if (!result.isValid()) {
            onInvalid.accept(result);
        }
        return result;
    }

    private static void throwIfInvalid(ValidationResult result) {
        if (!result.isValid()) {
            throw new DrefValidationException(result);
        }
    }

    /**
     * Validates a single property value against property rules.
     * Delegates all rule evaluation to regl. A rule whose parameter names another
     * property is left out: there is no record to find it in.
     */
    public static ValidationResult validateProperty(Object value, Property property) {
        return validateProperty(value, property, null);
    }

    /**
     * As {@link #validateProperty(Object, Property)}, but domain-format aware: temporal
     * properties whose domain declares an epoch format accept whole {@link Number} values.
     */
    public static ValidationResult validateProperty(Object value, Property property, Formats domainFormats) {
        RecordCheck check = new RecordCheck(domainFormats);
        check.property(property, Records.plain(property, value, domainFormats));
        return check.result();
    }

    /**
     * Validates a single property value, throwing a {@link DrefValidationException}
     * when validation does not pass.
     */
    public static void validatePropertyOrThrow(Object value, Property property) {
        throwIfInvalid(validateProperty(value, property));
    }
}
