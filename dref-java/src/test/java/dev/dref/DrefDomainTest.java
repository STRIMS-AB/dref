package dev.dref;

import dev.regl.ValidationError;
import dev.regl.ValidationResult;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/** Parsing a domain document: model references (specification §3.1). */
public class DrefDomainTest {

    private static Map<String, Object> property(String name, String type, boolean key) {
        return Map.of("name", name, "type", type, "key", key);
    }

    private static Map<String, Object> domain(List<Map<String, Object>> models) {
        return Map.of("name", "shop", "models", models);
    }

    @Test
    void aModelReferenceIsTheReferencedKeysType() {
        // Product refers forward to Category, Order refers back to Product and to itself
        DrefDomain d = DrefDomain.from(domain(List.of(
                Map.of("name", "Product", "properties", List.of(
                        property("id", "String", true),
                        Map.of("name", "categoryId", "type", "#Category", "required", true))),
                Map.of("name", "Category", "properties", List.of(property("id", "Integer", true))),
                Map.of("name", "Order", "properties", List.of(
                        property("id", "String", true),
                        Map.of("name", "lines", "type", "#Product", "list", true),
                        property("parent", "#Order", false))))));

        DomainModel product = d.model("Product");
        Property categoryId = product.properties().stream().filter(p -> p.name().equals("categoryId")).findFirst().orElseThrow();
        assertEquals(FieldType.INTEGER, categoryId.type());
        assertTrue(categoryId.required());
        Property lines = d.model("Order").properties().stream().filter(p -> p.name().equals("lines")).findFirst().orElseThrow();
        assertEquals(FieldType.STRING, lines.type());
        assertTrue(lines.list(), "a to-many link is a list of keys");

        assertTrue(DrefValidator.validateInstance(Map.of("id", "p1", "categoryId", 7), product).isValid());
        assertFalse(DrefValidator.validateInstance(Map.of("id", "p1", "categoryId", "seven"), product).isValid(),
                "the value is checked as the referenced key's type");
        assertFalse(DrefValidator.validateInstance(Map.of("id", "p1"), product).isValid(), "a required reference is required");
    }

    @Test
    void aReferenceToAnUndeclaredModelIsAnError() {
        IllegalArgumentException unknown = assertThrows(IllegalArgumentException.class, () -> DrefDomain.from(domain(List.of(
                Map.of("name", "Product", "properties", List.of(property("categoryId", "#Category", false)))))));
        assertEquals("Property 'Product.categoryId' references unknown model '#Category' (declare the model in this domain).",
                unknown.getMessage());

        IllegalArgumentException invalid = assertThrows(IllegalArgumentException.class, () -> DrefDomain.from(domain(List.of(
                Map.of("name", "Product", "properties", List.of(property("categoryId", "#category", false)))))));
        assertTrue(invalid.getMessage().contains("invalid model reference '#category'"), invalid.getMessage());
    }

    @Test
    void aReferenceToAModelWithoutAKeyUsesItsFirstProperty() {
        DrefDomain d = DrefDomain.from(domain(List.of(
                Map.of("name", "Tag", "properties", List.of(property("code", "Integer", false))),
                Map.of("name", "Post", "properties", List.of(property("tag", "#Tag", false))))));
        assertEquals(FieldType.INTEGER, d.model("Post").properties().get(0).type());
    }

    private static Map<String, Object> rule(String type, Object param) {
        return Map.of("type", type, "param", param);
    }

    private static Property property(DomainModel model, String name) {
        return model.properties().stream().filter(p -> p.name().equals(name)).findFirst().orElseThrow();
    }

    /** A reference holds a key of the referenced model, so it follows that key's field type and its own rules. */
    @Test
    void aModelReferenceFollowsTheRulesOfTheReferencedKey() {
        DrefDomain d = DrefDomain.from(Map.of(
                "name", "payments",
                "defaults", Map.of("fields", Map.of(
                        "token", Map.of("type", "String", "rules", List.of(rule("maxLength", 28))),
                        "customerId", Map.of("type", "token", "rules", List.of(rule("pattern", "^cus_[a-z0-9]{4,24}$"))))),
                "models", List.of(
                        Map.of("name", "AmlScreening", "properties", List.of(
                                property("id", "String", true),
                                Map.of("name", "customerId", "type", "#Customer", "required", true,
                                        "rules", List.of(rule("endsWith", "eu"))))),
                        Map.of("name", "Customer", "properties", List.of(
                                Map.of("name", "id", "type", "customerId", "key", true,
                                        "rules", List.of(rule("startsWith", "cus_"))))))));

        DomainModel aml = d.model("AmlScreening");
        Property customerId = property(aml, "customerId");
        assertEquals(FieldType.STRING, customerId.type());
        assertEquals(List.of("maxLength", "pattern", "startsWith", "endsWith"),
                customerId.rules().stream().map(dev.regl.Rule::code).toList(),
                "the field type's base first, then the field type, the key's own, the reference's own");
        assertTrue(DrefValidator.validateInstance(Map.of("id", "a1", "customerId", "cus_4471eu"), aml).isValid());
        ValidationResult wrong = DrefValidator.validateInstance(Map.of("id", "a1", "customerId", "4471eu"), aml);
        assertEquals(List.of("customerId"), wrong.errors().stream().map(ValidationError::field).distinct().toList());
        assertEquals(List.of("customerId"), DrefValidator.validateInstance(
                Map.of("id", "a1", "customerId", "cus_4471"), aml).errors().stream().map(ValidationError::field).toList(),
                "its own rules still apply");
        assertTrue(d.validate().isValid(), d.validate().errors().toString());
    }

    @Test
    void aReferenceToAReferenceFollowsTheEndKeyAndLeavesTheKeysMarkersBehind() {
        DrefDomain d = DrefDomain.from(domain(List.of(
                Map.of("name", "Merchant", "properties", List.of(
                        property("opened", "String", false),
                        Map.of("name", "id", "type", "String", "key", true, "rules", List.of(
                                rule("startsWith", "mrc_"), Map.of("type", "immutable"), rule("contains", "$opened"))))),
                Map.of("name", "Store", "properties", List.of(property("merchant", "#Merchant", true))),
                Map.of("name", "Visit", "properties", List.of(
                        property("id", "String", true),
                        Map.of("name", "store", "type", "#Store", "required", true))))));

        Property store = property(d.model("Visit"), "store");
        assertEquals(List.of("startsWith"), store.rules().stream().map(dev.regl.Rule::code).toList(),
                "immutable and a rule naming a sibling stay with the key");
        assertFalse(store.isImmutable());
        assertTrue(property(d.model("Merchant"), "id").isImmutable());
        assertFalse(DrefValidator.validateInstance(Map.of("id", "v1", "store", "berlin_kiosk"), d.model("Visit")).isValid());
        assertTrue(DrefValidator.validateInstance(Map.of("id", "v1", "store", "mrc_berlin_kiosk"), d.model("Visit")).isValid());
        assertTrue(d.validate().isValid(), d.validate().errors().toString());
    }

    @Test
    void aReferenceCycleIsAStringWithNoRules() {
        DrefDomain d = DrefDomain.from(domain(List.of(
                Map.of("name", "Left", "properties", List.of(Map.of("name", "right", "type", "#Right", "key", true,
                        "rules", List.of(rule("minLength", 2))))),
                Map.of("name", "Right", "properties", List.of(Map.of("name", "left", "type", "#Left", "key", true))))));
        Property right = property(d.model("Left"), "right");
        assertEquals(FieldType.STRING, right.type());
        assertEquals(List.of("minLength"), right.rules().stream().map(dev.regl.Rule::code).toList(),
                "the cycle adds nothing; the property keeps its own");
        assertEquals(List.of(), property(d.model("Right"), "left").rules());
    }

    /**
     * {@code immutable} is DRef's marker, not a rule a value passes or fails: a document
     * that declares it (on a property or on its field type) still validates its instances.
     */
    @Test
    void theImmutableRuleMarksThePropertyAndIsNotEvaluated() {
        DrefDomain d = DrefDomain.from(Map.of(
                "name", "shop",
                "defaults", Map.of("fields", Map.of(
                        "Timestamp", Map.of("type", "DateTime", "rules", List.of(Map.of("type", "immutable"))))),
                "models", List.of(
                        Map.of("name", "Customer", "properties", List.of(
                                Map.of("name", "id", "type", "String", "key", true, "required", true, "rules", List.of(
                                        Map.of("type", "startsWith", "param", "cus_"), Map.of("type", "immutable"))),
                                Map.of("name", "createdAt", "type", "Timestamp"),
                                Map.of("name", "locked", "type", "String", "immutable", true),
                                Map.of("name", "email", "type", "String"))))));

        DomainModel customer = d.model("Customer");
        Property id = customer.properties().get(0);
        assertTrue(id.isImmutable());
        assertEquals(List.of("startsWith"), id.rules().stream().map(dev.regl.Rule::code).toList(),
                "the marker is not one of the value's rules");
        assertTrue(customer.properties().get(1).isImmutable(), "declared by the field type");
        assertTrue(customer.properties().get(1).rules().isEmpty());
        assertTrue(customer.properties().get(2).isImmutable(), "declared as an attribute");
        assertFalse(customer.properties().get(3).isImmutable());
        assertEquals(ModelType.ENTITY, customer.classify());

        assertTrue(DrefValidator.validateInstance(Map.of("id", "cus_1", "email", "a@b.co"), customer).isValid());
        assertFalse(DrefValidator.validateInstance(Map.of("id", "1"), customer).isValid(),
                "the property's other rules still apply");
        assertTrue(DrefValidator.validateProperty("cus_1", id).isValid());
    }

    // ------------------------------------------------------------------ what a document may not say

    private static String refusal(Map<String, Object> document) {
        return assertThrows(IllegalArgumentException.class, () -> DrefDomain.from(document)).getMessage();
    }

    private static Map<String, Object> customer(Map<String, Object> property) {
        return domain(List.of(Map.of("name", "Customer", "properties", List.of(property("id", "String", true), property))));
    }

    @Test
    void aDocumentThatCannotBeReadSaysWhere() {
        assertEquals("Rule 'maxLength' of 'Customer.name' takes a whole number.",
                refusal(customer(Map.of("name", "name", "type", "String", "rules", List.of(rule("maxLength", 2.5))))));
        assertEquals("Rule 'pattern' of 'Customer.name' needs a parameter.",
                refusal(customer(Map.of("name", "name", "type", "String", "rules", List.of(Map.of("type", "pattern"))))));
        assertEquals("Rule 'after' of 'Customer.name' must name a property after its '$' ('$fieldName').",
                refusal(customer(Map.of("name", "name", "type", "String", "rules", List.of(rule("after", "$"))))));
        assertEquals("Rule 'email' of 'defaults.fields.Contact' takes no parameter.",
                refusal(Map.of("name", "shop", "defaults", Map.of("fields", Map.of("Contact", Map.of("type", "String",
                        "rules", List.of(rule("email", true))))))));
        assertEquals("Property 'Customer.home' embeds unknown model '@Address' (declare the model in this domain).",
                refusal(customer(Map.of("name", "home", "type", "@Address"))));
        assertEquals("Property 'Customer.home' has an invalid embedded value '@address' (expected '@ModelName' with an upper-case model name).",
                refusal(customer(Map.of("name", "home", "type", "@address"))));
        assertEquals("models[0].properties[1].extensions must be an object, but got LIST.",
                refusal(customer(Map.of("name", "name", "type", "String", "extensions", List.of("acme")))));
        assertEquals("Unknown field type: 'string' of 'Customer.name' (declare it under defaults.fields or use a builtin type).",
                refusal(customer(Map.of("name", "name", "type", "string"))), "a type is named as it is written in the specification");
        assertEquals("Unknown field type: 'Text' of 'defaults.fields.Contact' (declare it under defaults.fields or use a builtin type).",
                refusal(Map.of("name", "shop", "defaults", Map.of("fields", Map.of("Contact", Map.of("type", "Text"))))));
    }

    /** {@code from} refuses these, so only a domain made with the builders can hold them. */
    @Test
    void aDomainMadeWithTheBuildersIsCheckedLikeADocument() {
        Map<String, DomainFieldType> fields = new java.util.LinkedHashMap<>();
        fields.put("String", new DomainFieldType(FieldType.STRING, false, List.of()));
        fields.put("e-mail", new DomainFieldType(FieldType.STRING, false, List.of()));
        fields.put("Code", new DomainFieldType(FieldType.STRING, false, List.of(
                new dev.regl.Rule(dev.regl.RuleType.MAX_LENGTH, 2.5), dev.regl.Rule.custom("startsLike", "$"))));
        DrefDomain d = DrefDomain.builder("shop")
                .defaults(new DomainDefaults(new Formats(" ", null, null), Map.of(), fields))
                .scope(new DomainScope("sales")).scope(new DomainScope("sales"))
                .model(DomainModel.builder("Customer")
                        .property(Property.builder("id", FieldType.STRING).key(true).build())
                        .property(Property.builder("country", FieldType.STRING).referenceModelName("Country").build())
                        .property(Property.builder("agent", FieldType.STRING).referenceModelName("agent").build())
                        .build())
                .build();
        assertEquals(List.of(
                "defaults.formats.date pattern",
                "defaults.fields.String shadowBuiltin",
                "defaults.fields.e-mail pattern",
                "defaults.fields.Code param",
                "defaults.fields.Code fieldRef",
                "scopes[sales] duplicateScope",
                "Customer.country unknownModelReference",
                "Customer.agent modelReference"),
                d.validate().errors().stream().map(e -> e.field() + " " + e.rule()).toList());
    }

    @Test
    void aModelWithoutANameIsReportedAndHidesNoOther() {
        DrefDomain d = DrefDomain.builder("shop")
                .model(DomainModel.builder(null)
                        .property(Property.builder("id", FieldType.STRING).key(true).build())
                        .build())
                .model(DomainModel.builder("Money")
                        .property(Property.builder("amount", FieldType.NUMBER).immutable().build())
                        .build())
                .model(DomainModel.builder("Order").display("{price.amount}")
                        .property(Property.builder("id", FieldType.STRING).key(true).build())
                        .property(Property.embedded("price", "Money").build())
                        .build())
                .build();
        assertEquals(List.of("name pattern"), d.validate().errors().stream().map(e -> e.field() + " " + e.rule()).toList());
        assertEquals(List.of("price.amount type"), DrefValidator.validateInstance(
                Map.of("id", "o-1", "price", Map.of("amount", "10")), d.model("Order")).errors().stream()
                .map(e -> e.field() + " " + e.rule()).toList());
    }

    @Test
    void aMisspelledAttributeIsNamedAlsoWhenTheDocumentIsRefused() {
        Map<String, Object> key = Map.of("name", "id", "type", "String", "key", true);
        DrefDomain read = DrefDomain.from(Map.of("name", "Shop", "models", List.of(Map.of("name", "Order",
                "properties", List.of(key, Map.of("name", "total", "type", "Number", "requierd", true))))));
        ValidationResult result = read.validate();
        assertTrue(result.isValid());
        assertEquals(List.of("'models[0].properties[1].requierd' is not an attribute of DRef, so it is ignored."),
                result.warnings().stream().map(w -> w.message()).toList());

        IllegalArgumentException refused = assertThrows(IllegalArgumentException.class, () -> DrefDomain.from(
                Map.of("name", "Shop", "models", List.of(Map.of("name", "Order",
                        "properties", List.of(key, Map.of("name", "total", "tpye", "Number")))))));
        assertEquals("Property requires a 'name' and a 'type'. "
                + "'models[0].properties[1].tpye' is not an attribute of DRef, so it is ignored.", refused.getMessage());
    }
}
