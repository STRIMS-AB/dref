package dev.dref;

import dev.regl.Rule;
import dev.regl.RuleType;
import dev.regl.Range;
import dev.regl.ValidationError;
import dev.regl.ValidationResult;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.stream.Collectors;

/**
 * In-memory representation of a DRef Domain Document: the domain configuration
 * (name, version, description, {@code defaults}), its scopes, and its models.
 * Scopes and models are siblings — each model may reference a scope by name via
 * {@link DomainModel#scope()}, but a model without a scope lives directly in the
 * domain.
 *
 * <p>Instances are parsed from a JSON-shaped {@code Map} (as produced by any JSON
 * library, e.g. Jackson or Gson) with {@link #from(Map)}, or built programmatically
 * with {@link #builder(String)}. The domain supports updates after construction:
 * scopes and models can be added or removed, and the configuration changed.
 *
 * <p>A property that holds an embedded value ({@code @Address}) finds the value's model
 * here, at the moment it is needed: {@link #model(String)} gives a model that is checked
 * with the definitions this domain has then, also after one of them was replaced.
 *
 * <p>The domain provides the {@code defaults.formats} used to validate
 * {@code Date}/{@code DateTime}/{@code Time} values across its models.
 */
public class DrefDomain {

    private String name;
    private String version;
    private String description;
    private DomainDefaults defaults;
    private Map<String, Object> extensions = Map.of();
    /** What {@link #from} passed over in the document it read; none for a domain that is built. */
    private List<ValidationError> unknownAttributes = List.of();

    /** Mutable — {@link #addScope}/{@link #removeScope}/{@link #scope(String)}. */
    private final List<DomainScope> scopes = new CopyOnWriteArrayList<>();
    /** Mutable — {@link #addModel}/{@link #removeModel}/{@link #model(String)}: a record may be checked meanwhile. */
    private final List<DomainModel> models = new CopyOnWriteArrayList<>();

    public DrefDomain(String name, String version, String description, DomainDefaults defaults,
                      List<DomainScope> scopes, List<DomainModel> models) {
        this(name, version, description, defaults, scopes, models, Map.of());
    }

    public DrefDomain(String name, String version, String description, DomainDefaults defaults,
                      List<DomainScope> scopes, List<DomainModel> models, Map<String, Object> extensions) {
        this.name = name;
        this.version = version;
        this.description = description;
        this.defaults = defaults;
        this.extensions = Extensions.copyOf(extensions);
        if (scopes != null) this.scopes.addAll(scopes);
        if (models != null) models.forEach(model -> this.models.add(lookingHere(model)));
    }

    public static Builder builder(String name) {
        return new Builder(name);
    }

    /**
     * Parses a JSON-shaped map into a {@link DrefDomain}. The map may be produced
     * by any JSON library; every element is expected as {@code Map}/{@code List}/
     * {@code String}/{@code Number}/{@code Boolean}. Structure mirrors the JSON
     * Schema at {@code dref-spec/domain.schema.json}.
     *
     * <p>An attribute that DRef does not have, such as a misspelled one, is ignored, and {@link #validate()}
     * warns about it. When the document is refused, the message names these attributes too: one of them may be why.
     *
     * @throws IllegalArgumentException if these objects cannot hold the document: something in it has the
     *         wrong shape, such as a text where a list belongs, or is one of the errors that
     *         the specification marks with † (§5.6). The message says what and where.
     */
    public static DrefDomain from(Map<String, Object> map) {
        if (map == null) {
            throw new IllegalArgumentException("Domain document map cannot be null.");
        }
        List<ValidationError> unknownAttributes = Attributes.unknownIn(map);
        try {
            DrefDomain domain = read(Part.of(map, ""));
            domain.unknownAttributes = unknownAttributes;
            return domain;
        } catch (IllegalArgumentException refused) {
            if (unknownAttributes.isEmpty()) throw refused;
            throw new IllegalArgumentException(refused.getMessage() + " " + unknownAttributes.stream()
                    .map(ValidationError::message).collect(Collectors.joining(" ")), refused);
        }
    }

    private static DrefDomain read(Part document) {
        String name = document.text("name");
        if (name == null) {
            throw new IllegalArgumentException("Domain document requires a 'name'.");
        }
        DrefDomain domain = new DrefDomain(name, document.text("version"), document.text("description"),
                null, null, null, extensionsOf(document));
        domain.defaults = parseDefaults(document.part("defaults"));

        for (Part scope : document.parts("scopes")) {
            String scopeName = scope.text("name");
            if (scopeName == null) {
                throw new IllegalArgumentException("Scope requires a 'name'.");
            }
            domain.scopes.add(new DomainScope(scopeName, scope.text("description")));
        }

        Map<String, DomainFieldType> fieldTypes = domain.fieldTypes();
        List<Part> models = document.parts("models");
        Map<String, Part> modelsByName = new LinkedHashMap<>();
        for (Part model : models) {
            String modelName = model.text("name");
            if (modelName != null) modelsByName.putIfAbsent(modelName, model);
        }
        for (Part model : models) {
            domain.addModel(parseModel(model, fieldTypes, modelsByName));
        }
        return domain;
    }

    // ------------------------------------------------------------------ accessors

    public String name() { return name; }
    public String version() { return version; }
    public String description() { return description; }
    public DomainDefaults defaults() { return defaults; }
    public Map<String, Object> extensions() { return extensions; }

    /**
     * A warning for each attribute that DRef does not have in the document {@link #from} read. The places are those of
     * that document: a later change of this domain does not move them.
     */
    List<ValidationError> unknownAttributes() { return unknownAttributes; }

    /** The domain's default formats, falling back to ISO when not declared. */
    public Formats formats() {
        return defaults != null ? defaults.effectiveFormats() : Formats.ISO;
    }

    /** The resolved domain field types declared under {@code defaults.fields} (name -> definition). */
    public Map<String, DomainFieldType> fieldTypes() {
        return defaults != null ? defaults.fields() : Map.of();
    }

    public List<DomainScope> scopes() { return List.copyOf(scopes); }
    public List<DomainModel> models() { return List.copyOf(models); }

    public DomainScope scope(String scopeName) {
        for (DomainScope scope : scopes) {
            if (scope.name().equals(scopeName)) return scope;
        }
        return null;
    }

    /** The model of this name, or {@code null}: the first one when several have it. */
    public DomainModel model(String modelName) {
        for (DomainModel model : models) {
            if (Objects.equals(model.name(), modelName)) return model;
        }
        return null;
    }

    // ------------------------------------------------------------------ updates

    public DrefDomain setName(String name) { this.name = name; return this; }
    public DrefDomain setVersion(String version) { this.version = version; return this; }
    public DrefDomain setDescription(String description) { this.description = description; return this; }
    public DrefDomain setDefaults(DomainDefaults defaults) { this.defaults = defaults; return this; }
    public DrefDomain setExtensions(Map<String, Object> extensions) {
        this.extensions = Extensions.copyOf(extensions);
        return this;
    }

    public DrefDomain addScope(DomainScope scope) {
        scopes.add(scope);
        return this;
    }

    public boolean removeScope(String scopeName) {
        return scopes.removeIf(s -> s.name().equals(scopeName));
    }

    /** Adds a model. The models of the embedded values it holds are found in this domain from now on. */
    public DrefDomain addModel(DomainModel model) {
        models.add(lookingHere(model));
        return this;
    }

    private DomainModel lookingHere(DomainModel model) {
        boolean holdsValues = model.properties().stream().anyMatch(Property::isEmbeddedValue);
        return !holdsValues ? model : model.withProperties(model.properties().stream()
                .map(p -> p.isEmbeddedValue() ? p.lookingUp(() -> model(p.embeddedModelName())) : p)
                .toList());
    }

    public boolean removeModel(String modelName) {
        return models.removeIf(m -> m.name().equals(modelName));
    }

    /**
     * Validates this domain document: configuration, scopes, models (each via
     * {@link DrefValidator#validateModel}) and the model scope references and
     * mapping definitions. An attribute that DRef does not have in the document that {@link #from}
     * read is an {@code unknownAttribute} warning.
     */
    public ValidationResult validate() {
        return DrefValidator.validateDomain(this);
    }

    // ------------------------------------------------------------------ parsing

    private static DomainDefaults parseDefaults(Part defaults) {
        if (defaults == null) return null;
        Part declared = defaults.part("formats");
        Formats formats = declared == null ? new Formats(null, null, null)
                : new Formats(declared.text("date"), declared.text("time"), declared.text("dateTime"));

        Map<String, RawFieldType> rawFields = new LinkedHashMap<>();
        Part fields = defaults.part("fields");
        for (String name : fields == null ? Set.<String>of() : fields.held().keySet()) {
            if (FieldType.fromLabelOrNull(name) != null) {
                throw new IllegalArgumentException(
                        "Domain field type '" + name + "' shadows a builtin field type.");
            }
            if (!FIELD_TYPE_NAME.matcher(name).matches()) {
                throw new IllegalArgumentException("Domain field type '" + name
                        + "' must have a name of letters, digits and underscores that starts with a letter.");
            }
            Part field = fields.part(name);
            String type = field == null ? null : field.text("type");
            if (type == null) {
                throw new IllegalArgumentException("Domain field type '" + name + "' requires a 'type'.");
            }
            rawFields.put(name, new RawFieldType(
                    type,
                    field.isTrue("list"),
                    parseRules("defaults.fields." + name, field),
                    field.text("description"),
                    field.flag("searchable"),
                    sensitivityOf(field),
                    field.text("unit")));
        }

        Map<String, Object> extra = new LinkedHashMap<>(defaults.held());
        extra.keySet().removeAll(Set.of("formats", "fields"));
        return new DomainDefaults(formats, extra, resolveFieldTypes(rawFields));
    }

    private static Sensitivity sensitivityOf(Part part) {
        return part.word("sensitivity", Sensitivity.values(), Sensitivity::getValue);
    }

    private static ModelAuthority authorityOf(Part part) {
        return part.word("authority", ModelAuthority.values(), ModelAuthority::getValue);
    }

    /**
     * Resolves every {@code defaults.fields} declaration to a builtin-backed
     * {@link DomainFieldType}, expanding macro-to-macro references depth-first
     * with cycle detection.
     */
    private static Map<String, DomainFieldType> resolveFieldTypes(Map<String, RawFieldType> raw) {
        Map<String, DomainFieldType> resolved = new LinkedHashMap<>();
        for (String name : raw.keySet()) {
            resolveFieldType(name, raw, resolved, new LinkedHashSet<>());
        }
        return Map.copyOf(resolved);
    }

    private static DomainFieldType resolveFieldType(String name, Map<String, RawFieldType> raw,
                                                    Map<String, DomainFieldType> resolved, Set<String> stack) {
        DomainFieldType cached = resolved.get(name);
        if (cached != null) {
            return cached;
        }
        if (!stack.add(name)) {
            List<String> cycle = new ArrayList<>(stack);
            cycle.add(name);
            throw new IllegalArgumentException("Domain field type cycle detected: " + String.join(" -> ", cycle));
        }
        RawFieldType decl = raw.get(name);
        FieldType builtin = FieldType.fromLabelOrNull(decl.typeLabel());
        if (builtin != null) {
            stack.remove(name);
            DomainFieldType result = new DomainFieldType(
                    builtin, decl.list(), decl.rules(),
                    decl.description(), decl.searchable(), decl.sensitivity(), decl.unit());
            resolved.put(name, result);
            return result;
        }
        if (!raw.containsKey(decl.typeLabel())) {
            throw new IllegalArgumentException("Unknown field type: '" + decl.typeLabel() + "' of 'defaults.fields." + name
                    + "' (declare it under defaults.fields or use a builtin type).");
        }
        DomainFieldType base = resolveFieldType(decl.typeLabel(), raw, resolved, stack);
        stack.remove(name);
        List<Rule> merged = new ArrayList<>(base.rules());
        merged.addAll(decl.rules());
        DomainFieldType result = new DomainFieldType(
                base.type(),
                base.list() || decl.list(),
                merged,
                decl.description(),
                decl.searchable() != null ? decl.searchable() : base.searchable(),
                decl.sensitivity() != null ? decl.sensitivity() : base.sensitivity(),
                decl.unit() != null ? decl.unit() : base.unit());
        resolved.put(name, result);
        return result;
    }

    /** Reads the rules of {@code holder}, a property or a field type, which {@code where} names: {@code Order.total}. */
    private static List<Rule> parseRules(String where, Part holder) {
        List<Rule> rules = new ArrayList<>();
        for (Part rule : holder.parts("rules")) {
            rules.add(parseRule(where, rule));
        }
        return rules;
    }

    private static DomainModel parseModel(Part model, Map<String, DomainFieldType> fieldTypes, Map<String, Part> models) {
        String modelName = model.text("name");
        if (modelName == null) {
            throw new IllegalArgumentException("Model requires a 'name'.");
        }
        DomainModel.Builder builder = DomainModel.builder(modelName)
                .authority(authorityOf(model))
                .scope(model.text("scope"))
                .description(model.text("description"))
                .display(model.text("display"))
                .deprecated(model.isTrue("deprecated"))
                .ephemeral(model.flag("ephemeral"))
                .extensions(extensionsOf(model));
        String ttl = model.text("ttl");
        if (ttl != null) builder.ttl(ttl);
        Part count = model.part("count");
        if (count != null) builder.count(new Range(count.number("min"), count.number("max")));

        for (Part mapping : model.parts("mapsFrom")) {
            builder.map(parseMapping(mapping));
        }
        for (Part property : model.parts("properties")) {
            builder.property(parseProperty(modelName, property, fieldTypes, models));
        }
        return builder.build();
    }

    /** The prefix of a model reference type ({@code #Customer}): a foreign key to that model's key. */
    public static final String MODEL_REFERENCE_PREFIX = "#";

    /** The prefix of an embedded value type ({@code @Address}): the instance of another model, held inside. */
    public static final String EMBEDDED_VALUE_PREFIX = "@";

    /** The rule that marks a property as written once ({@code { "type": "immutable" }}). */
    public static final String IMMUTABLE_RULE = "immutable";

    private static final java.util.regex.Pattern MODEL_NAME = java.util.regex.Pattern.compile("[A-Z][a-zA-Z0-9_]*");

    static final java.util.regex.Pattern FIELD_TYPE_NAME = java.util.regex.Pattern.compile("[a-zA-Z][a-zA-Z0-9_]*");

    /** What a model reference validates as: the referenced key's type and the rules that key follows. */
    private record ReferencedKey(FieldType type, List<Rule> rules) {
        static final ReferencedKey UNRESOLVED = new ReferencedKey(FieldType.STRING, List.of());
    }

    /**
     * What a model reference validates as (specification §3.1): the referenced model's key
     * property (its first property when it declares no key), with that key's type and the
     * rules it follows, following references and domain field types. The referenced model
     * must be declared in the same document.
     */
    private static ReferencedKey referencedKey(String where, String typeLabel, Map<String, DomainFieldType> fieldTypes,
                                               Map<String, Part> models) {
        String target = typeLabel.substring(MODEL_REFERENCE_PREFIX.length());
        if (!MODEL_NAME.matcher(target).matches()) {
            throw new IllegalArgumentException("Property '" + where + "' has an invalid model reference '" + typeLabel
                    + "' (expected '#ModelName' with an upper-case model name).");
        }
        if (!models.containsKey(target)) {
            throw new IllegalArgumentException("Property '" + where + "' references unknown model '" + typeLabel
                    + "' (declare the model in this domain).");
        }
        ReferencedKey key = keyOf(target, fieldTypes, models, new LinkedHashSet<>());
        return key != null ? key : ReferencedKey.UNRESOLVED;
    }

    /**
     * The key of {@code modelName}: its type, and its rules, those of its field type first
     * (or, for a key that is itself a reference, those of the key it references), then its
     * own. {@code immutable} and a rule whose parameter names a sibling ({@code $field})
     * stay with the key: they say nothing about a value held by another model. Null when
     * the key cannot be resolved (a reference cycle, or an embedded value, which is no key):
     * the reference is then a {@code String} with no rules of the key.
     */
    private static ReferencedKey keyOf(String modelName, Map<String, DomainFieldType> fieldTypes,
                                       Map<String, Part> models, Set<String> seen) {
        if (!seen.add(modelName)) return null;
        Part model = models.get(modelName);
        if (model == null) return null;
        List<Part> properties = model.parts("properties");
        if (properties.isEmpty()) return null;
        Part key = properties.stream().filter(p -> p.isTrue("key")).findFirst().orElse(properties.get(0));
        String label = key.text("type");
        if (label == null || label.startsWith(EMBEDDED_VALUE_PREFIX)) return null;

        FieldType type = FieldType.fromLabelOrNull(label);
        List<Rule> rules = new ArrayList<>();
        if (type == null && label.startsWith(MODEL_REFERENCE_PREFIX)) {
            ReferencedKey referenced = keyOf(label.substring(MODEL_REFERENCE_PREFIX.length()), fieldTypes, models, seen);
            if (referenced == null) return null;
            type = referenced.type();
            rules.addAll(referenced.rules());
        } else if (type == null) {
            DomainFieldType macro = fieldTypes.get(label);
            if (macro == null) return null; // the key's own parse reports it
            type = macro.type();
            rules.addAll(macro.rules());
        }
        rules.addAll(parseRules(modelName + "." + key.text("name"), key));
        rules.removeIf(rule -> IMMUTABLE_RULE.equals(rule.code()) || RuleParameters.sibling(rule.value()) != null);
        return new ReferencedKey(type, List.copyOf(rules));
    }

    private static Property parseProperty(String modelName, Part property, Map<String, DomainFieldType> fieldTypes,
                                          Map<String, Part> models) {
        String propertyName = property.text("name");
        String typeLabel = property.text("type");
        if (propertyName == null || typeLabel == null) {
            throw new IllegalArgumentException("Property requires a 'name' and a 'type'.");
        }
        String where = modelName + "." + propertyName;
        DomainFieldType macro = null;
        ReferencedKey referenced = null;
        String referenceModelName = null;
        String embeddedModelName = null;
        FieldType type = FieldType.fromLabelOrNull(typeLabel);
        if (type == null && typeLabel.startsWith(MODEL_REFERENCE_PREFIX)) {
            referenced = referencedKey(where, typeLabel, fieldTypes, models);
            referenceModelName = typeLabel.substring(MODEL_REFERENCE_PREFIX.length());
            type = referenced.type();
        } else if (type == null && typeLabel.startsWith(EMBEDDED_VALUE_PREFIX)) {
            String target = typeLabel.substring(EMBEDDED_VALUE_PREFIX.length());
            if (!MODEL_NAME.matcher(target).matches()) {
                throw new IllegalArgumentException("Property '" + where + "' has an invalid embedded value '" + typeLabel
                        + "' (expected '@ModelName' with an upper-case model name).");
            }
            if (!models.containsKey(target)) {
                throw new IllegalArgumentException("Property '" + where + "' embeds unknown model '" + typeLabel
                        + "' (declare the model in this domain).");
            }
            embeddedModelName = target;
            type = FieldType.INFERRED;
        } else if (type == null) {
            macro = fieldTypes.get(typeLabel);
            if (macro == null) {
                throw new IllegalArgumentException("Unknown field type: '" + typeLabel + "' of '" + where
                        + "' (declare it under defaults.fields or use a builtin type).");
            }
            type = macro.type();
        }
        Boolean propSearchable = property.flag("searchable");
        Sensitivity propSensitivity = sensitivityOf(property);
        String propUnit = property.text("unit");
        Property.Builder builder = Property.builder(propertyName, type)
                .required(property.isTrue("required"))
                .key(property.isTrue("key"))
                .list(property.isTrue("list") || (macro != null && macro.list()))
                .description(property.text("description"))
                .referenceModelName(referenceModelName)
                .embeddedModelName(embeddedModelName)
                .relation(parseRelation(property.part("relation")))
                .searchable(propSearchable != null ? propSearchable : (macro != null ? macro.searchable() : null))
                .sensitivity(propSensitivity != null ? propSensitivity : (macro != null ? macro.sensitivity() : null))
                .unit(propUnit != null ? propUnit : (macro != null ? macro.unit() : null))
                .deprecated(property.isTrue("deprecated"))
                .ephemeral(property.flag("ephemeral"))
                .extensions(extensionsOf(property));
        ModelAuthority authority = authorityOf(property);
        if (authority != null) builder.authority(authority);
        if (macro != null) {
            for (Rule rule : macro.rules()) {
                addRule(builder, rule);
            }
        }
        if (referenced != null) {
            for (Rule rule : referenced.rules()) {
                builder.addRule(rule);
            }
        }
        for (Rule rule : parseRules(where, property)) {
            addRule(builder, rule);
        }
        if (property.isTrue("immutable")) {
            builder.immutable(true);
        }
        return builder.build();
    }

    /**
     * Adds one declared rule to a property. {@code immutable} is DRef's own marker, not a
     * rule a value can pass or fail: it sets {@link Property#isImmutable()} and stays out of
     * the rules handed to regl, which has no such rule and would refuse the property.
     */
    private static void addRule(Property.Builder builder, Rule rule) {
        if (IMMUTABLE_RULE.equals(rule.code())) {
            builder.immutable(true);
        } else {
            builder.addRule(rule);
        }
    }

    private static Rule parseRule(String where, Part rule) {
        String code = rule.text("type");
        if (code == null) {
            throw new IllegalArgumentException("A rule of '" + where + "' requires a 'type'.");
        }
        Object param = normalizeIntegralNumbers(rule.held().get("param"));
        if ("$".equals(param)) {
            throw new IllegalArgumentException("Rule '" + code + "' of '" + where
                    + "' must name a property after its '$' ('$fieldName').");
        }
        String problem = RuleParameters.problem(code, param);
        if (problem != null) {
            throw new IllegalArgumentException("Rule '" + code + "' of '" + where + "' " + problem + ".");
        }
        String description = rule.text("description");
        // DRef states severity per rule, as regl does; regl's constructor still
        // takes the boolean, so `warn` (or legacy warnOnly: true) is what becomes warnOnly there.
        boolean warnOnly = "warn".equals(rule.word("severity", new String[] {"error", "warn"}, word -> word))
                || "true".equalsIgnoreCase(String.valueOf(rule.held().get("warnOnly")));

        if (RuleType.RANGE.code().equals(code)) {
            param = RuleParameters.fitted(code, param);
        }
        return Rule.custom(code, param, description, warnOnly);
    }

    /**
     * JSON libraries deserialize whole numbers as {@link Double}/{@link Float}
     * (e.g. Gson yields {@code 100.0} for {@code 100}). Rule parameters
     * are validated against the evaluator's declared type (e.g. {@code Integer}
     * for {@code maxLength}), so integral numeric params are normalized to
     * {@code Integer}.
     */
    static Object normalizeIntegralNumbers(Object param) {
        if (param instanceof Double d) {
            if (d == Math.rint(d) && !d.isInfinite(d) && d >= Integer.MIN_VALUE && d <= Integer.MAX_VALUE) {
                return d.intValue();
            }
        } else if (param instanceof Float f) {
            if (f == Math.rint(f) && !f.isInfinite(f) && f >= Integer.MIN_VALUE && f <= Integer.MAX_VALUE) {
                return f.intValue();
            }
        }
        return param;
    }

    /**
     * Parses a Mapping Definition — the {@code name}/{@code provider}/{@code version}/
     * {@code description}/{@code fields} object described in the specification
     * (§6.1, §6.2) — into a {@link MappingDefinition}.
     *
     * <p>This is the same parser used for a model's {@code mapsFrom} entries, so a
     * definition obtained here is indistinguishable from one embedded in a domain
     * document. Callers that hold a mapping definition outside a domain document
     * (an orchestrator binding an external payload to a known model, say) parse it
     * here rather than reimplementing the field and transform vocabulary, which
     * would drift from the catalog.
     *
     * <p>The returned definition carries no target model: in the specification a
     * mapping is embedded in the model it imports onto. A caller that needs a target
     * supplies it to {@link DrefMapper} and {@link DrefValidator} separately.
     *
     * @throws IllegalArgumentException if {@code name} is absent, a field mapping has
     *         no {@code from}, a multi-field {@code from} has no {@code to}, a
     *         transform type or parameter is not in the catalog, or something has the wrong
     *         shape, such as a text where a list belongs.
     */
    public static MappingDefinition parseMapping(Map<String, Object> mapping) {
        return parseMapping(Part.of(mapping, ""));
    }

    private static MappingDefinition parseMapping(Part mapping) {
        String mappingName = mapping.text("name");
        if (mappingName == null) {
            throw new IllegalArgumentException("Mapping definition requires a 'name'.");
        }
        MappingDefinition.Builder builder = MappingDefinition.builder(mappingName)
                .provider(mapping.text("provider"))
                .version(mapping.text("version"))
                .description(mapping.text("description"));
        for (Part field : mapping.partsOrTexts("fields", "from")) {
            Object from = field.held().get("from");
            if (from == null) {
                throw new IllegalArgumentException("Field mapping requires a 'from'.");
            }
            String to = field.text("to");
            List<Transform> transforms = new ArrayList<>();
            for (Part step : field.partsOrTexts("transform", "type")) {
                transforms.add(new Transform(TransformType.fromCode(step.text("type")), step.held().get("param")));
            }
            builder.field(from instanceof List<?>
                    ? new FieldMapping(null, field.texts("from"), to, transforms)
                    : new FieldMapping(field.text("from"), to, transforms));
        }
        return builder.build();
    }

    private static PropertyRelation parseRelation(Part relation) {
        if (relation == null) return null;
        return new PropertyRelation(
                relation.text("as"),
                relation.text("description"),
                relation.text("inverse"),
                relation.text("inverseDescription"));
    }

    /** The {@code extensions} of the domain, a model or a property. */
    private static Map<String, Object> extensionsOf(Part part) {
        Part extensions = part.part("extensions");
        return extensions == null ? null : extensions.held();
    }

    public static class Builder {
        private String name;
        private String version = null;
        private String description = null;
        private DomainDefaults defaults = null;
        private Map<String, Object> extensions = Map.of();
        private final List<DomainScope> scopes = new ArrayList<>();
        private final List<DomainModel> models = new ArrayList<>();

        public Builder(String name) {
            this.name = name;
        }

        public Builder name(String name) { this.name = name; return this; }
        public Builder version(String version) { this.version = version; return this; }
        public Builder description(String description) { this.description = description; return this; }
        public Builder defaults(DomainDefaults defaults) { this.defaults = defaults; return this; }
        public Builder formats(Formats formats) { this.defaults = DomainDefaults.of(formats); return this; }
        public Builder scope(DomainScope scope) { this.scopes.add(scope); return this; }
        public Builder model(DomainModel model) { this.models.add(model); return this; }
        public Builder extensions(Map<String, Object> extensions) { this.extensions = Extensions.copyOf(extensions); return this; }
        public Builder extension(String key, Object value) { this.extensions = Extensions.with(extensions, key, value); return this; }

        public DrefDomain build() {
            return new DrefDomain(name, version, description, defaults, scopes, models, extensions);
        }
    }

    /** Raw {@code defaults.fields} declaration before resolution to a builtin-backed {@link DomainFieldType}. */
    private record RawFieldType(String typeLabel, boolean list, List<Rule> rules,
                                String description, Boolean searchable, Sensitivity sensitivity, String unit) {}
}