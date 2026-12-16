package dev.dref;

import dev.regl.Rule;
import dev.regl.RuleType;
import dev.regl.Range;

import java.util.ArrayList;
import java.util.List;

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
    boolean deprecated
) {
    public Property {
        rules = rules == null ? List.of() : List.copyOf(rules);
        if (referenceModelName != null && referenceModelName.isBlank()) {
            referenceModelName = null;
        }
    }

    public Property(String name, FieldType type, boolean required, boolean key, boolean list,
                    boolean immutable, String description, List<Rule> rules, ModelAuthority authority) {
        this(name, type, required, key, list, immutable, description, rules, authority,
                null, null, null, null, null, false);
    }

    public Property(String name, FieldType type, boolean required, boolean key, boolean list,
                    boolean immutable, String description, List<Rule> rules) {
        this(name, type, required, key, list, immutable, description, rules, null,
                null, null, null, null, null, false);
    }

    public static Builder builder(String name, FieldType type) {
        return new Builder(name, type);
    }

    public boolean isImmutable() {
        return immutable;
    }

    /** Whether this property originated from a {@code #Model} foreign-key reference. */
    public boolean isModelReference() {
        return referenceModelName != null;
    }

    /** Effective sensitivity, defaulting to {@link Sensitivity#INTERNAL} when unspecified. */
    public Sensitivity effectiveSensitivity() {
        return sensitivity != null ? sensitivity : Sensitivity.INTERNAL;
    }

    /**
     * Effective searchability: {@code secret} properties are never searchable; otherwise explicit
     * {@code searchable} wins, defaulting to {@code true} only for non-reference {@link FieldType#STRING}.
     */
    public boolean effectiveSearchable() {
        if (effectiveSensitivity() == Sensitivity.SECRET) return false;
        if (searchable != null) return searchable;
        return referenceModelName == null && type == FieldType.STRING;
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
                    referenceModelName, relation, searchable, sensitivity, unit, deprecated);
        }
    }
}
