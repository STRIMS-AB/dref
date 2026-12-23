package dev.dref;

import dev.regl.Range;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * One model of a domain: its properties and what is declared about the whole.
 *
 * <p>{@code ephemeral} is {@code null} when the model does not say it, and {@code authorityDeclared} tells an
 * {@code authority} that was given from the default: a model whose instances are embedded in others may declare
 * neither (specification §3.1.1). What counts for a record is {@link #isEphemeral()} and {@link #authority()}.
 */
public record DomainModel(
    String name,
    ModelAuthority authority,
    String ttl,
    Range count,
    String scope,
    List<MappingDefinition> mapsFrom,
    List<Property> properties,
    String description,
    String display,
    boolean deprecated,
    Boolean ephemeral,
    Map<String, Object> extensions,
    boolean authorityDeclared
) {
    public DomainModel {
        if (authority == null) {
            authority = ModelAuthority.INTERNAL;
            authorityDeclared = false;
        }
        mapsFrom = mapsFrom == null ? List.of() : List.copyOf(mapsFrom);
        properties = properties == null ? List.of() : List.copyOf(properties);
        extensions = Extensions.copyOf(extensions);
    }

    /** Convenience constructor matching DRef 1.1 (without ephemeral or extensions). */
    public DomainModel(String name, ModelAuthority authority, String ttl, Range count,
                       String scope, List<MappingDefinition> mapsFrom, List<Property> properties,
                       String description, String display, boolean deprecated) {
        this(name, authority, ttl, count, scope, mapsFrom, properties, description, display, deprecated,
                null, Map.of(), true);
    }

    /**
     * Convenience constructor matching DRef 1.0 (without description, display, or deprecated).
     */
    public DomainModel(String name, ModelAuthority authority, String ttl, Range count,
                       String scope, List<MappingDefinition> mapsFrom, List<Property> properties) {
        this(name, authority, ttl, count, scope, mapsFrom, properties, null, null, false);
    }

    /**
     * Convenience constructor for a model without a scope reference and without
     * incoming mappings (the common case for programmatic usage).
     */
    public DomainModel(String name, ModelAuthority authority, String ttl,
                       Range count, List<Property> properties) {
        this(name, authority, ttl, count, null, List.of(), properties, null, null, false);
    }

    /**
     * Architectural classification is derived, not declared (DRef 1.1.0 §2.2):
     * <ul>
     *   <li>{@code configuration} when {@link #hasCountRange()} and either there is no key
     *       or {@code count.max == 1} (so bounded entities like {@code max: 50000} stay entities);</li>
     *   <li>{@code event} when {@link #isImmutable()} and {@link #hasKey()};</li>
     *   <li>{@code value} when {@link #isImmutable()} without a key;</li>
     *   <li>{@code entity} otherwise (must declare at least one key property).</li>
     * </ul>
     */
    public ModelType classify() {
        if (hasCountRange() && (!hasKey() || Integer.valueOf(1).equals(count.max()))) {
            return ModelType.CONFIGURATION;
        }
        if (isImmutable()) {
            return hasKey() ? ModelType.EVENT : ModelType.VALUE;
        }
        return ModelType.ENTITY;
    }

    /** Whether at least one property is marked as a key. */
    public boolean hasKey() {
        return properties.stream().anyMatch(Property::key);
    }

    /**
     * Whether the model constrains the number of instances (a count range is declared).
     */
    public boolean hasCountRange() {
        return count != null && count.isBounded();
    }

    /**
     * An instance is immutable when it has at least one property and every property is immutable.
     */
    public boolean isImmutable() {
        return !properties.isEmpty() && properties.stream().allMatch(Property::isImmutable);
    }

    public boolean isMutable() {
        return !isImmutable();
    }

    /** Whether what this model declares is never stored, unless a property says otherwise (specification §3.3). */
    public boolean isEphemeral() {
        return Boolean.TRUE.equals(ephemeral);
    }

    /**
     * This model as its records are stored: without the properties that are ephemeral. A stored record is
     * checked against it, so nothing asks for what was never stored.
     */
    public DomainModel durable() {
        List<Property> stored = properties.stream().filter(p -> !p.effectiveEphemeral(this)).toList();
        return stored.size() == properties.size() ? this : withProperties(stored);
    }

    /** Looks up a property by exact name, or returns {@code null}. */
    public Property property(String propertyName) {
        for (Property p : properties) {
            if (Objects.equals(p.name(), propertyName)) return p;
        }
        return null;
    }

    /** Looks up a {@code mapsFrom} definition by exact name, or returns {@code null}. */
    public MappingDefinition mapping(String mappingName) {
        for (MappingDefinition m : mapsFrom) {
            if (m.name().equals(mappingName)) return m;
        }
        return null;
    }

    /** This model with other properties. */
    DomainModel withProperties(List<Property> others) {
        return new DomainModel(name, authority, ttl, count, scope, mapsFrom, others,
                description, display, deprecated, ephemeral, extensions, authorityDeclared);
    }

    public static Builder builder(String name) {
        return new Builder(name);
    }

    public static class Builder {
        private final String name;
        private ModelAuthority authority = null;
        private String ttl = null;
        private Range count = null;
        private String scope = null;
        private String description = null;
        private String display = null;
        private boolean deprecated = false;
        private Boolean ephemeral = null;
        private Map<String, Object> extensions = Map.of();
        private final List<MappingDefinition> mapsFrom = new ArrayList<>();
        private final List<Property> properties = new ArrayList<>();

        public Builder(String name) {
            this.name = name;
        }

        public Builder authority(ModelAuthority authority) { this.authority = authority; return this; }
        public Builder ttl(String ttl) { this.ttl = ttl; return this; }
        public Builder count(Range count) { this.count = count; return this; }
        public Builder scope(String scope) { this.scope = scope; return this; }
        public Builder description(String description) { this.description = description; return this; }
        public Builder display(String display) { this.display = display; return this; }
        public Builder deprecated(boolean deprecated) { this.deprecated = deprecated; return this; }
        public Builder ephemeral(Boolean ephemeral) { this.ephemeral = ephemeral; return this; }
        public Builder extensions(Map<String, Object> extensions) { this.extensions = Extensions.copyOf(extensions); return this; }
        public Builder extension(String key, Object value) { this.extensions = Extensions.with(extensions, key, value); return this; }
        public Builder map(MappingDefinition mapping) { this.mapsFrom.add(mapping); return this; }
        public Builder property(Property property) { this.properties.add(property); return this; }

        public DomainModel build() {
            return new DomainModel(name, authority, ttl, count, scope, mapsFrom, properties,
                    description, display, deprecated, ephemeral, extensions, true);
        }
    }
}
