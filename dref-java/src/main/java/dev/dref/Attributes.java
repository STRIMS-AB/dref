package dev.dref;

import dev.regl.ValidationError;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The attributes each part of a document may have, as {@code domain.schema.json} lists them, and the search for others,
 * such as a misspelled one (specification §5.6). It looks at names alone: what has the wrong shape is passed over,
 * because {@link Part} refuses it.
 */
final class Attributes {

    private static final Set<String> DOMAIN =
            Set.of("$schema", "name", "version", "description", "defaults", "scopes", "models", "extensions");
    private static final Set<String> FORMATS = Set.of("date", "time", "dateTime");
    private static final Set<String> FIELD_TYPE =
            Set.of("type", "list", "description", "searchable", "sensitivity", "unit", "rules");
    private static final Set<String> SCOPE = Set.of("name", "description");
    private static final Set<String> MODEL = Set.of("name", "description", "display", "deprecated", "ephemeral", "scope",
            "authority", "ttl", "count", "mapsFrom", "properties", "extensions");
    private static final Set<String> COUNT = Set.of("min", "max");
    /** {@code immutable} is not in the schema, which has the rule of that name, but both implementations read it. */
    private static final Set<String> PROPERTY = Set.of("name", "type", "id", "description", "required", "key", "list",
            "authority", "searchable", "sensitivity", "unit", "deprecated", "ephemeral", "immutable", "relation", "rules",
            "extensions");
    private static final Set<String> RELATION = Set.of("as", "description", "inverse", "inverseDescription");
    private static final Set<String> RULE = Set.of("type", "param", "description", "severity");
    private static final Set<String> MAPPING = Set.of("name", "provider", "version", "description", "fields");
    private static final Set<String> MAPPING_FIELD = Set.of("from", "to", "transform");
    private static final Set<String> TRANSFORM = Set.of("type", "param");

    private final List<ValidationError> unknown = new ArrayList<>();

    private Attributes() {}

    /** A warning for each attribute of the document that DRef does not have. One that is {@code null} is none. */
    static List<ValidationError> unknownIn(Map<String, Object> document) {
        Attributes search = new Attributes();
        search.domain(document);
        return List.copyOf(search.unknown);
    }

    private void domain(Map<String, Object> domain) {
        check(domain, "", DOMAIN);
        if (domain.get("defaults") instanceof Map<?, ?> defaults) { // What else it holds is allowed (§5.1)
            check(defaults.get("formats"), "defaults.formats", FORMATS);
            if (defaults.get("fields") instanceof Map<?, ?> fields) {
                fields.forEach((name, field) -> withRules(field, "defaults.fields." + name, FIELD_TYPE));
            }
        }
        each(domain, "", "scopes", (scope, place) -> check(scope, place, SCOPE));
        each(domain, "", "models", this::model);
    }

    private void model(Object model, String place) {
        check(model, place, MODEL);
        check(held(model, "count"), place + ".count", COUNT);
        each(model, place, "mapsFrom", this::mapping);
        each(model, place, "properties", (property, at) -> {
            withRules(property, at, PROPERTY);
            check(held(property, "relation"), at + ".relation", RELATION);
        });
    }

    private void withRules(Object holder, String place, Set<String> known) {
        check(holder, place, known);
        each(holder, place, "rules", (rule, at) -> check(rule, at, RULE));
    }

    private void mapping(Object mapping, String place) {
        check(mapping, place, MAPPING);
        each(mapping, place, "fields", (field, at) -> {
            check(field, at, MAPPING_FIELD);
            each(field, at, "transform", (step, stepAt) -> check(step, stepAt, TRANSFORM));
        });
    }

    private void check(Object part, String place, Set<String> known) {
        if (!(part instanceof Map<?, ?> held)) return;
        held.forEach((key, value) -> {
            String name = String.valueOf(key);
            if (value == null || known.contains(name)) return;
            String at = inside(place, name);
            unknown.add(new ValidationError(at, "unknownAttribute", value,
                    "'" + at + "' is not an attribute of DRef, so it is ignored."));
        });
    }

    private interface Look {
        void at(Object part, String place);
    }

    private static void each(Object holder, String place, String name, Look look) {
        if (!(held(holder, name) instanceof List<?> list)) return;
        int i = 0;
        for (Object item : list) look.at(item, inside(place, name) + "[" + i++ + "]");
    }

    private static Object held(Object holder, String name) {
        return holder instanceof Map<?, ?> map ? map.get(name) : null;
    }

    private static String inside(String place, String name) {
        return place.isEmpty() ? name : place + "." + name;
    }
}
