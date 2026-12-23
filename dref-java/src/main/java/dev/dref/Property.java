package dev.dref;

import dev.regl.Rule;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Deque;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;

/**
 * One property of a {@link DomainModel}: its type and what is declared about it.
 *
 * <p>A property that holds an embedded value ({@code @Address}) names the value's model, and
 * {@code embeddedModelLookup} finds the definition of that name at the moment it is needed. A
 * {@link DrefDomain} gives each of its models a lookup into itself, so a value is always checked
 * against the definition the domain holds then. Read the definition with {@link #embeddedModel()}.
 */
public record Property(
    String name,
    FieldType type,
    boolean required,
    boolean key,
    boolean list,
    boolean immutable,
    String description,
    List<Rule> rules,
    ModelAuthority authority,
    String referenceModelName,
    PropertyRelation relation,
    Boolean searchable,
    Sensitivity sensitivity,
    String unit,
    boolean deprecated,
    String embeddedModelName,
    Supplier<DomainModel> embeddedModelLookup,
    Boolean ephemeral,
    Map<String, Object> extensions
) {
    public Property {
        rules = rules == null ? List.of() : List.copyOf(rules);
        if (referenceModelName != null && referenceModelName.isBlank()) {
            referenceModelName = null;
        }
        extensions = Extensions.copyOf(extensions);
    }

    /** Convenience constructor matching DRef 1.1 (without embedded values, ephemeral, or extensions). */
    public Property(String name, FieldType type, boolean required, boolean key, boolean list,
                    boolean immutable, String description, List<Rule> rules, ModelAuthority authority,
                    String referenceModelName, PropertyRelation relation, Boolean searchable,
                    Sensitivity sensitivity, String unit, boolean deprecated) {
        this(name, type, required, key, list, immutable, description, rules, authority,
                referenceModelName, relation, searchable, sensitivity, unit, deprecated,
                null, null, null, Map.of());
    }

    public Property(String name, FieldType type, boolean required, boolean key, boolean list,
                    boolean immutable, String description, List<Rule> rules, ModelAuthority authority) {
        this(name, type, required, key, list, immutable, description, rules, authority,
                null, null, null, null, null, false, null, null, null, Map.of());
    }

    public Property(String name, FieldType type, boolean required, boolean key, boolean list,
                    boolean immutable, String description, List<Rule> rules) {
        this(name, type, required, key, list, immutable, description, rules, null,
                null, null, null, null, null, false, null, null, null, Map.of());
    }

    public static Builder builder(String name, FieldType type) {
        return new Builder(name, type);
    }

    /**
     * A property that holds an embedded value ({@code @Address}), whose model is found by its name in the
     * {@link DrefDomain} this property's own model is added to. Outside a domain nothing is there to check
     * the value against, and validation says so.
     */
    public static Builder embedded(String name, String embeddedModelName) {
        return new Builder(name, FieldType.INFERRED).embeddedModelName(embeddedModelName);
    }

    /**
     * As {@link #embedded(String, String)}, with a definition of the value for use outside a domain. In a
     * domain the definition that the domain holds under this name counts.
     */
    public static Builder embedded(String name, DomainModel embeddedModel) {
        return new Builder(name, FieldType.INFERRED).embeddedModel(embeddedModel);
    }

    public boolean isImmutable() {
        return immutable;
    }

    /** Whether this property originated from a {@code #Model} foreign-key reference. */
    public boolean isModelReference() {
        return referenceModelName != null;
    }

    /** Whether this property holds an embedded value ({@code @Address}), one or a list of them. */
    public boolean isEmbeddedValue() {
        return embeddedModelName != null;
    }

    /**
     * The model of the embedded value this property holds, as it is defined now. {@code null} when it
     * holds none, and when no definition is there: the domain does not declare the model, or this
     * property's own model is in no domain.
     */
    public DomainModel embeddedModel() {
        return embeddedModelLookup == null ? null : embeddedModelLookup.get();
    }

    /** A copy of this property that finds its embedded value's model through {@code lookup}. */
    Property lookingUp(Supplier<DomainModel> lookup) {
        return new Property(name, type, required, key, list, immutable, description, rules, authority,
                referenceModelName, relation, searchable, sensitivity, unit, deprecated,
                embeddedModelName, lookup, ephemeral, extensions);
    }

    /** Whether this property is never stored: its own {@code ephemeral} when it says so, else its model's. */
    public boolean effectiveEphemeral(DomainModel owner) {
        return ephemeral != null ? ephemeral : (owner != null && owner.isEphemeral());
    }

    /** The sensitivity declared here, {@link Sensitivity#INTERNAL} when none is. */
    Sensitivity ownSensitivity() {
        return sensitivity != null ? sensitivity : Sensitivity.INTERNAL;
    }

    /**
     * Effective sensitivity: the declared one, {@link Sensitivity#INTERNAL} when none is. An embedded
     * value is as sensitive as the most sensitive thing in it, all the way down, when that is more.
     * One whose model is not there ({@link #embeddedModel}) may hold anything: it is {@link Sensitivity#SECRET}.
     */
    public Sensitivity effectiveSensitivity() {
        Sensitivity highest = ownSensitivity();
        // Each model once: a value can be reached in many ways, and a wrong one can hold itself.
        Set<DomainModel> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        Deque<Property> open = new ArrayDeque<>(List.of(this));
        while (!open.isEmpty()) {
            Property property = open.pop();
            if (property.ownSensitivity().isStricterThan(highest)) highest = property.ownSensitivity();
            DomainModel value = property.embeddedModel();
            if (value == null && property.isEmbeddedValue()) return Sensitivity.SECRET;
            if (value != null && seen.add(value)) open.addAll(value.properties());
        }
        return highest;
    }

    /**
     * Effective searchability: {@code secret} properties are never searchable; otherwise explicit
     * {@code searchable} wins, defaulting to {@code true} only for non-reference, non-embedded
     * {@link FieldType#STRING}.
     */
    public boolean effectiveSearchable() {
        if (effectiveSensitivity() == Sensitivity.SECRET) return false;
        if (searchable != null) return searchable;
        return referenceModelName == null && embeddedModelName == null && type == FieldType.STRING;
    }

    /** Two properties are equal when they declare the same, wherever each finds its embedded value's model. */
    @Override
    public boolean equals(Object other) {
        return other instanceof Property that && declared().equals(that.declared());
    }

    @Override
    public int hashCode() {
        return declared().hashCode();
    }

    private List<Object> declared() {
        return Arrays.asList(name, type, required, key, list, immutable, description, rules, authority,
                referenceModelName, relation, searchable, sensitivity, unit, deprecated,
                embeddedModelName, ephemeral, extensions);
    }

    public static class Builder implements dev.regl.AllRules<Builder> {
        private final String name;
        private final FieldType type;
        private boolean required = false;
        private boolean key = false;
        private boolean list = false;
        private boolean immutable = false;
        private String description = null;
        private ModelAuthority authority = null;
        private String referenceModelName = null;
        private PropertyRelation relation = null;
        private Boolean searchable = null;
        private Sensitivity sensitivity = null;
        private String unit = null;
        private boolean deprecated = false;
        private String embeddedModelName = null;
        private Supplier<DomainModel> embeddedModelLookup = null;
        private Boolean ephemeral = null;
        private Map<String, Object> extensions = Map.of();
        private List<Rule> rules = List.of();

        public Builder(String name, FieldType type) {
            this.name = name;
            this.type = type;
        }

        public Builder required(boolean required) { this.required = required; return this; }
        public Builder immutable(boolean immutable) { this.immutable = immutable; return this; }
        public Builder immutable() { this.immutable = true; return this; }
        public Builder key(boolean key) { this.key = key; return this; }
        public Builder list(boolean list) { this.list = list; return this; }
        public Builder description(String desc) { this.description = desc; return this; }
        public Builder authority(ModelAuthority authority) { this.authority = authority; return this; }
        public Builder referenceModelName(String referenceModelName) { this.referenceModelName = referenceModelName; return this; }
        public Builder relation(PropertyRelation relation) { this.relation = relation; return this; }
        public Builder searchable(Boolean searchable) { this.searchable = searchable; return this; }
        public Builder sensitivity(Sensitivity sensitivity) { this.sensitivity = sensitivity; return this; }
        public Builder unit(String unit) { this.unit = unit; return this; }
        public Builder deprecated(boolean deprecated) { this.deprecated = deprecated; return this; }
        /** See {@link Property#embedded(String, String)}. */
        public Builder embeddedModelName(String embeddedModelName) {
            this.embeddedModelName = embeddedModelName;
            this.embeddedModelLookup = null;
            return this;
        }
        /** See {@link Property#embedded(String, DomainModel)}. */
        public Builder embeddedModel(DomainModel embeddedModel) {
            this.embeddedModelName = embeddedModel.name();
            this.embeddedModelLookup = () -> embeddedModel;
            return this;
        }
        public Builder ephemeral(Boolean ephemeral) { this.ephemeral = ephemeral; return this; }
        public Builder extensions(Map<String, Object> extensions) { this.extensions = Extensions.copyOf(extensions); return this; }
        public Builder extension(String key, Object value) { this.extensions = Extensions.with(extensions, key, value); return this; }
        public Builder rules(List<Rule> rules) { this.rules = rules != null ? List.copyOf(rules) : List.of(); return this; }

        @Override
        public Builder addRule(Rule rule) {
            List<Rule> list = new ArrayList<>(rules);
            list.add(rule);
            this.rules = List.copyOf(list);
            return this;
        }

        public Property build() {
            return new Property(name, type, required, key, list, immutable, description, rules, authority,
                    referenceModelName, relation, searchable, sensitivity, unit, deprecated,
                    embeddedModelName, embeddedModelLookup, ephemeral, extensions);
        }
    }
}
