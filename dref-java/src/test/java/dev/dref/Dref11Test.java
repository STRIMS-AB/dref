package dev.dref;

import dev.regl.Range;
import dev.regl.ValidationResult;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

public class Dref11Test {

    @Test
    void durationParsesAllUnits() {
        assertEquals(5L, DrefDuration.parseSeconds("5s"));
        assertEquals(120L, DrefDuration.parseSeconds("2m"));
        assertEquals(7_200L, DrefDuration.parseSeconds("2h"));
        assertEquals(86_400L * 30, DrefDuration.parseSeconds("30d"));
        assertEquals(2_592_000L, DrefDuration.parseSeconds("1M"));
        assertEquals(31_536_000L, DrefDuration.parseSeconds("1y"));
        assertFalse(DrefDuration.isValid("0d"));
        assertFalse(DrefDuration.isValid("persistent"));
        assertFalse(DrefDuration.isValid("-5s"));
    }

    @Test
    void displayValidatesAndFormats() {
        assertTrue(DrefDisplay.hasValidSyntax("ProductName"));
        assertTrue(DrefDisplay.hasValidSyntax("{firstName} {lastName}"));
        assertFalse(DrefDisplay.hasValidSyntax("{firstName"));
        assertFalse(DrefDisplay.hasValidSyntax("{}"));
        assertEquals(List.of("firstName", "lastName"), DrefDisplay.referencedProperties("{firstName} {lastName}"));
        assertEquals("Ada Lovelace", DrefDisplay.format("{firstName} {lastName}", Map.of("firstName", "Ada", "lastName", "Lovelace")));
        assertEquals("Ada", DrefDisplay.format("{firstName} {lastName}", Map.of("firstName", "Ada")));
        assertNull(DrefDisplay.format("{firstName}", Map.of()));
    }

    @Test
    void relationDefaultAsStripsKeySuffix() {
        assertEquals("customer", PropertyRelation.defaultAs("customerId"));
        assertEquals("customer", PropertyRelation.defaultAs("customer_id"));
        assertEquals("tags", PropertyRelation.defaultAs("tagIds"));
        assertEquals("tags", PropertyRelation.defaultAs("tag_ids"));
        assertNull(PropertyRelation.defaultAs("id"));
        assertNull(PropertyRelation.defaultAs("noneId"));
        assertFalse(PropertyRelation.isValidName("none"));
        assertTrue(PropertyRelation.isValidName("orders"));
    }

    @Test
    void classifyHandlesConfigurationEventValueEntity() {
        DomainModel singleton = DomainModel.builder("Settings")
                .count(new Range(1, 1))
                .property(Property.builder("id", FieldType.STRING).key(true).build())
                .build();
        assertEquals(ModelType.CONFIGURATION, singleton.classify());

        DomainModel unkeyedConfig = DomainModel.builder("RateLimit")
                .count(new Range(0, 10))
                .property(Property.builder("rps", FieldType.INTEGER).build())
                .build();
        assertEquals(ModelType.CONFIGURATION, unkeyedConfig.classify());

        DomainModel boundedEntity = DomainModel.builder("Product")
                .count(new Range(0, 50_000))
                .property(Property.builder("sku", FieldType.STRING).key(true).build())
                .property(Property.builder("name", FieldType.STRING).build())
                .build();
        assertEquals(ModelType.ENTITY, boundedEntity.classify());

        DomainModel event = DomainModel.builder("PaymentProcessed")
                .property(Property.builder("id", FieldType.STRING).key(true).immutable().build())
                .property(Property.builder("amount", FieldType.NUMBER).immutable().build())
                .build();
        assertEquals(ModelType.EVENT, event.classify());

        DomainModel value = DomainModel.builder("Money")
                .property(Property.builder("amount", FieldType.NUMBER).immutable().build())
                .property(Property.builder("currency", FieldType.STRING).immutable().build())
                .build();
        assertEquals(ModelType.VALUE, value.classify());

        DomainModel empty = DomainModel.builder("Empty").build();
        assertFalse(empty.isImmutable());
        assertEquals(ModelType.ENTITY, empty.classify());
    }

    @Test
    void parsesAndInheritsNew11Fields() {
        DrefDomain d = DrefDomain.from(Map.of(
                "name", "shop",
                "defaults", Map.of("fields", Map.of(
                        "Email", Map.of("type", "String", "description", "Email address",
                                "sensitivity", "personal", "searchable", true),
                        "SecretToken", Map.of("type", "String", "sensitivity", "secret", "searchable", true),
                        "Euro", Map.of("type", "Number", "unit", "EUR"))),
                "models", List.of(
                        Map.of("name", "Customer", "description", "A buyer", "display", "{email}", "deprecated", true,
                                "properties", List.of(
                                        Map.of("name", "id", "type", "String", "key", true),
                                        Map.of("name", "email", "type", "Email"),
                                        Map.of("name", "token", "type", "SecretToken"))),
                        Map.of("name", "Order", "ttl", "90d", "properties", List.of(
                                Map.of("name", "id", "type", "String", "key", true),
                                Map.of("name", "customerId", "type", "#Customer",
                                        "relation", Map.of("as", "customer", "inverse", "orders",
                                                "description", "Placing buyer", "inverseDescription", "Orders placed")),
                                Map.of("name", "total", "type", "Euro"),
                                Map.of("name", "legacyCode", "type", "String", "deprecated", true))))));

        assertTrue(d.validate().isValid(), () -> d.validate().errors().toString());
        DomainModel customer = d.model("Customer");
        assertEquals("A buyer", customer.description());
        assertEquals("{email}", customer.display());
        assertTrue(customer.deprecated());
        assertEquals(Sensitivity.PERSONAL, customer.property("email").effectiveSensitivity());
        assertTrue(customer.property("email").effectiveSearchable());
        assertEquals(Sensitivity.SECRET, customer.property("token").effectiveSensitivity());
        assertFalse(customer.property("token").effectiveSearchable(), "secret is never searchable");
        assertEquals("EUR", d.model("Order").property("total").unit());
        assertEquals("Customer", d.model("Order").property("customerId").referenceModelName());
        assertFalse(d.model("Order").property("customerId").effectiveSearchable());
        assertEquals("customer", d.model("Order").property("customerId").relation().as());
        assertEquals("orders", d.model("Order").property("customerId").relation().inverse());
    }

    @Test
    void validatesTtlDisplayRelationsAndMappingTargets() {
        DrefDomain bad = DrefDomain.from(Map.of(
                "name", "shop",
                "models", List.of(
                        Map.of("name", "Customer", "properties", List.of(
                                Map.of("name", "id", "type", "String", "key", true),
                                Map.of("name", "orders", "type", "String"))),
                        Map.of("name", "Order", "ttl", "forever", "display", "{missing}",
                                "mapsFrom", List.of(Map.of("name", "CSV", "fields", List.of(Map.of("from", "a", "to", "nope")))),
                                "properties", List.of(
                                        Map.of("name", "id", "type", "String", "key", true,
                                                "relation", Map.of("as", "bad")),
                                        Map.of("name", "customerId", "type", "#Customer",
                                                "relation", Map.of("as", "none", "inverse", "orders")))))));
        List<String> rules = bad.validate().errors().stream().map(e -> e.rule()).toList();
        assertTrue(rules.contains("pattern"), rules.toString());
        assertTrue(rules.contains("unknownDisplayProperty"), rules.toString());
        assertTrue(rules.contains("unknownMappingTarget"), rules.toString());
        assertTrue(rules.contains("invalidRelation"), rules.toString());
        assertTrue(rules.contains("invalidRelationName"), rules.toString());
        assertTrue(rules.contains("relationNameCollision"), rules.toString());
    }

    @Test
    void validateWriteWithPreviousAndRequireUnowned() {
        DomainModel order = DomainModel.builder("Order")
                .authority(ModelAuthority.CLIENT)
                .property(Property.builder("id", FieldType.STRING).key(true).required(true).immutable().build())
                .property(Property.builder("note", FieldType.STRING).build())
                .property(Property.builder("total", FieldType.NUMBER).authority(ModelAuthority.INTERNAL).required(true).build())
                .build();

        // Gateway POST: client omits internal required field when requireUnowned == false
        ValidationResult reqOk = DrefValidator.validateWrite(
                Map.of("id", "o1", "note", "hi"), null, order, Formats.ISO, ModelAuthority.CLIENT, false);
        assertTrue(reqOk.isValid(), () -> reqOk.errors().toString());

        // Create with requireUnowned == true fails when internal required field is omitted
        ValidationResult reqFail = DrefValidator.validateWrite(
                Map.of("id", "o1", "note", "hi"), null, order, Formats.ISO, ModelAuthority.CLIENT, true);
        assertFalse(reqFail.isValid());

        // Full-object PUT: client sends unchanged internal field (10.0 == 10) and unchanged immutable id
        Map<String, Object> prev = Map.of("id", "o1", "note", "hi", "total", 10);
        ValidationResult putOk = DrefValidator.validateWrite(
                Map.of("id", "o1", "note", "updated", "total", 10.0), prev, order, Formats.ISO, ModelAuthority.CLIENT);
        assertTrue(putOk.isValid(), () -> putOk.errors().toString());

        // Full-object PUT: client modifies internal field -> authority error
        ValidationResult authFail = DrefValidator.validateWrite(
                Map.of("id", "o1", "note", "updated", "total", 99), prev, order, Formats.ISO, ModelAuthority.CLIENT);
        assertEquals(List.of("authority"), authFail.errors().stream().map(e -> e.rule()).toList());

        // Full-object PUT: client omits internal field -> authority error
        Map<String, Object> stripped = new HashMap<>(Map.of("id", "o1", "note", "updated"));
        ValidationResult stripFail = DrefValidator.validateWrite(
                stripped, prev, order, Formats.ISO, ModelAuthority.CLIENT, false);
        assertEquals(List.of("authority"), stripFail.errors().stream().map(e -> e.rule()).toList());

        // Full-object PUT: internal modifies immutable id -> immutable error (even when writer is null ops override)
        ValidationResult immFail = DrefValidator.validateWrite(
                Map.of("id", "o2", "note", "hi", "total", 10), prev, order, Formats.ISO, null);
        assertEquals(List.of("immutable"), immFail.errors().stream().map(e -> e.rule()).toList());
    }

    @Test
    void compatibilityDiffClassifiesBreakingAndNonBreaking() {
        DrefDomain before = DrefDomain.from(Map.of(
                "name", "shop",
                "models", List.of(Map.of(
                        "name", "Order", "ttl", "30d", "count", Map.of("min", 1, "max", 100),
                        "properties", List.of(
                                Map.of("name", "id", "type", "String", "key", true),
                                Map.of("name", "status", "type", "String", "rules", List.of(
                                        Map.of("type", "enum", "param", List.of("open", "paid")))),
                                Map.of("name", "amount", "type", "Number", "rules", List.of(
                                        Map.of("type", "lessThanOrEqual", "param", 1000))))))));

        // Non-breaking evolution
        DrefDomain nonBreaking = DrefDomain.from(Map.of(
                "name", "shop",
                "models", List.of(Map.of(
                        "name", "Order", "ttl", "60d", "deprecated", true, "count", Map.of("min", 0, "max", 200),
                        "properties", List.of(
                                Map.of("name", "id", "type", "String", "key", true),
                                Map.of("name", "status", "type", "String", "rules", List.of(
                                        Map.of("type", "enum", "param", List.of("open", "paid", "shipped")))),
                                Map.of("name", "amount", "type", "Number", "rules", List.of(
                                        Map.of("type", "lessThanOrEqual", "param", 5000))),
                                Map.of("name", "note", "type", "String"))))));
        List<DrefCompatibility.Change> nbChanges = DrefCompatibility.diff(before, nonBreaking);
        assertTrue(DrefCompatibility.isCompatible(nbChanges), nbChanges.toString());

        // Breaking evolution
        DrefDomain breaking = DrefDomain.from(Map.of(
                "name", "shop",
                "models", List.of(Map.of(
                        "name", "Order", "ttl", "7d",
                        "properties", List.of(
                                Map.of("name", "id", "type", "String", "key", true),
                                Map.of("name", "status", "type", "String", "rules", List.of(
                                        Map.of("type", "enum", "param", List.of("open")))),
                                Map.of("name", "amount", "type", "Number", "sensitivity", "personal", "rules", List.of(
                                        Map.of("type", "lessThanOrEqual", "param", 500))),
                                Map.of("name", "requiredNew", "type", "String", "required", true))))));
        List<String> breakingCodes = DrefCompatibility.diff(before, breaking).stream()
                .filter(c -> c.severity() == DrefCompatibility.Severity.BREAKING)
                .map(DrefCompatibility.Change::code)
                .toList();
        assertTrue(breakingCodes.contains("ttlShortened"), breakingCodes.toString());
        assertTrue(breakingCodes.contains("ruleTightened"), breakingCodes.toString());
        assertTrue(breakingCodes.contains("sensitivityTightened"), breakingCodes.toString());
        assertTrue(breakingCodes.contains("requiredPropertyAdded"), breakingCodes.toString());
    }
}
