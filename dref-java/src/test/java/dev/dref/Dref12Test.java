package dev.dref;

import dev.regl.Rule;
import dev.regl.RuleType;
import dev.regl.ValidationResult;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/** Embedded values, ephemeral properties and extensions, beside what {@link ConformanceTest} asks of them. */
class Dref12Test {

    private static final List<Map<String, Object>> IMMUTABLE = List.of(Map.of("type", "immutable"));

    private static DrefDomain deliveries() {
        return DrefDomain.from(Map.of(
                "name", "Deliveries",
                "version", "0.1.0",
                "extensions", Map.of("acme.storage", Map.of("database", "deliveries", "keepDays", 90)),
                "models", List.of(
                        Map.of(
                                "name", "Coordinates",
                                "properties", List.of(
                                        Map.of("name", "lat", "type", "Number", "required", true, "rules", IMMUTABLE),
                                        Map.of("name", "lon", "type", "Number", "required", true, "rules", IMMUTABLE)
                                )
                        ),
                        Map.of(
                                "name", "Stop",
                                "properties", List.of(
                                        Map.of("name", "street", "type", "String", "required", true,
                                                "rules", List.of(Map.of("type", "immutable"), Map.of("type", "notEmpty"))),
                                        Map.of("name", "at", "type", "@Coordinates", "rules", IMMUTABLE)
                                )
                        ),
                        Map.of(
                                "name", "Delivery",
                                "authority", "internal",
                                "extensions", Map.of("acme.storage", Map.of("table", "delivery")),
                                "properties", List.of(
                                        Map.of("name", "id", "type", "String", "required", true, "key", true, "rules", IMMUTABLE),
                                        Map.of("name", "vanPosition", "type", "@Coordinates", "required", true, "ephemeral", true,
                                                "extensions", Map.of("acme.wire", Map.of("tag", 1))),
                                        Map.of("name", "stops", "type", "@Stop", "list", true,
                                                "rules", List.of(Map.of("type", "range", "param", Map.of("min", 1, "max", 5)))),
                                        Map.of("name", "driverOnline", "type", "Boolean", "authority", "client", "ephemeral", true)
                                )
                        ),
                        Map.of(
                                "name", "PositionReport",
                                "authority", "client",
                                "ephemeral", true,
                                "properties", List.of(
                                        Map.of("name", "sequence", "type", "Integer", "required", true, "key", true, "rules", IMMUTABLE),
                                        Map.of("name", "position", "type", "@Coordinates", "required", true, "rules", IMMUTABLE)
                                )
                        )
                )
        ));
    }

    private static final Map<String, Object> MALMO = Map.of("lat", 55.6, "lon", 13.0);

    /** The errors as {@code field rule}, in the order they are found. */
    private static List<String> errors(ValidationResult result) {
        return result.errors().stream().map(e -> e.field() + " " + e.rule()).toList();
    }

    private static Property key() {
        return Property.builder("id", FieldType.STRING).key(true).build();
    }

    private static DomainModel address(FieldType city) {
        return DomainModel.builder("Address")
                .property(Property.builder("city", city).required(true).immutable().build())
                .build();
    }

    // ------------------------------------------------------------------ embedded values

    @Test
    void aValueIsCheckedInsideTheRecordThatHoldsIt() {
        DrefDomain domain = deliveries();
        assertTrue(domain.validate().isValid(), () -> "Errors: " + domain.validate().errors());
        assertEquals(ModelType.VALUE, domain.model("Coordinates").classify());
        assertEquals(ModelType.ENTITY, domain.model("Delivery").classify());
        assertEquals(ModelType.EVENT, domain.model("PositionReport").classify());

        DomainModel delivery = domain.model("Delivery");
        Property position = delivery.property("vanPosition");
        assertTrue(position.isEmbeddedValue());
        assertEquals("Coordinates", position.embeddedModelName());
        assertEquals(domain.model("Coordinates"), position.embeddedModel());
        assertFalse(position.effectiveSearchable());

        assertEquals(List.of(), errors(DrefValidator.validateInstance(Map.of(
                "id", "d-1",
                "vanPosition", MALMO,
                "stops", List.of(Map.of("street", "Storgatan 1", "at", MALMO)),
                "driverOnline", true), delivery)));

        assertEquals(List.of("vanPosition.lat type", "stops[0].street notEmpty", "stops[1].street required", "stops[1].at.lon type"),
                errors(DrefValidator.validateInstance(Map.of(
                        "id", "d-1",
                        "vanPosition", Map.of("lat", "north", "lon", 13.0),
                        "stops", List.of(
                                Map.of("street", "   "),
                                Map.of("at", Map.of("lat", 55.6, "lon", "east")))), delivery)));

        assertEquals(List.of("vanPosition type"),
                errors(DrefValidator.validateInstance(Map.of("id", "d-1", "vanPosition", 42), delivery)));
        assertEquals(List.of("stops range"),
                errors(DrefValidator.validateInstance(Map.of("id", "d-1", "vanPosition", MALMO, "stops", List.of()), delivery)));
    }

    @Test
    void aValueIsWrittenUnderThePropertyThatHoldsIt() {
        DomainModel delivery = deliveries().model("Delivery");
        assertEquals(List.of("vanPosition authority"), errors(DrefValidator.validateWrite(
                Map.of("vanPosition", MALMO), null, delivery, null, ModelAuthority.CLIENT, false)));

        DomainModel report = deliveries().model("PositionReport");
        Map<String, Object> previous = Map.of("sequence", 1, "position", MALMO);
        assertEquals(List.of(), errors(DrefValidator.validateWrite(
                Map.of("sequence", 1, "position", Map.of("lon", 13, "lat", 55.60)), previous, report, null, ModelAuthority.CLIENT)));
        assertEquals(List.of("position immutable"), errors(DrefValidator.validateWrite(
                Map.of("sequence", 1, "position", Map.of("lat", 55.6, "lon", 12.9)), previous, report, null, ModelAuthority.CLIENT)));
    }

    @Test
    void whatCannotBeAnEmbeddedValueIsReported() {
        DomainModel user = DomainModel.builder("User").property(key()).build();
        DomainModel loopA = DomainModel.builder("LoopA").property(Property.embedded("b", "LoopB").immutable().build()).build();
        DomainModel loopB = DomainModel.builder("LoopB").property(Property.embedded("a", "LoopA").immutable().build()).build();
        DomainModel holder = DomainModel.builder("Holder")
                .property(key())
                .property(Property.embedded("anEntity", "User").build())
                .property(Property.embedded("missing", "Ghost").build())
                .property(Property.embedded("misspelt", "ghost").build())
                .property(Property.embedded("asKey", address(FieldType.STRING)).key(true).build())
                .property(Property.embedded("badRule", "Address").addRule(new Rule(RuleType.POSITIVE)).build())
                .build();

        ValidationResult result = DrefDomain.builder("Bad")
                .model(user).model(loopA).model(loopB).model(holder).model(address(FieldType.STRING))
                .build().validate();
        assertEquals(List.of(
                "LoopA.b embeddedValueCycle",
                "LoopB.a embeddedValueCycle",
                "asKey embeddedValueKey",
                "badRule ruleType",
                "Holder.anEntity embeddedValueNotValue",
                "Holder.missing unknownEmbeddedValue",
                "Holder.misspelt embeddedValue"), errors(result));
    }

    @Test
    void aValueModelSaysNeitherWhoWritesItNorWhetherItIsStored() {
        DomainModel holder = DomainModel.builder("User").property(key()).property(Property.embedded("card", "Card").build()).build();
        Property number = Property.builder("number", FieldType.STRING).immutable().build();
        DomainModel.Builder card = DomainModel.builder("Card").property(number);
        assertEquals(List.of(), errors(DrefDomain.builder("Shop").model(holder).model(card.build()).build().validate()));

        // The default counts too when it is written: it says something about the value either way.
        DomainModel declared = card.authority(ModelAuthority.INTERNAL).ephemeral(false)
                .property(Property.builder("holder", FieldType.STRING).immutable().authority(ModelAuthority.CLIENT).ephemeral(true).build())
                .build();
        assertEquals(List.of(
                "Card embeddedValueAuthority",
                "Card embeddedValueEphemeral",
                "Card.holder embeddedValueAuthority",
                "Card.holder embeddedValueEphemeral"),
                errors(DrefDomain.builder("Shop").model(holder).model(declared).build().validate()));

        // Nothing holds it here: it is written and stored on its own.
        assertEquals(List.of(), errors(DrefDomain.builder("Shop").model(declared).build().validate()));
    }

    // ------------------------------------------------------------------ values are looked up

    @Test
    void aDomainMadeWithTheBuildersChecksItsValues() {
        DomainModel user = DomainModel.builder("User").property(key()).property(Property.embedded("address", "Address").build()).build();
        DrefDomain domain = DrefDomain.builder("Shop").model(user).model(address(FieldType.STRING)).build();
        assertEquals(List.of("address.city type"), errors(DrefValidator.validateInstance(
                Map.of("id", "u-1", "address", Map.of("city", 5)), domain.model("User"))));
    }

    @Test
    void aModelThatIsReplacedCountsAtOnce() {
        DrefDomain domain = DrefDomain.builder("Shop")
                .model(address(FieldType.STRING))
                .model(DomainModel.builder("User").property(key())
                        .property(Property.embedded("address", "Address").build())
                        .property(Property.embedded("earlier", "Address").list(true).build()).build())
                .build();
        DomainModel user = domain.model("User");
        Map<String, Object> record = Map.of("id", "u-1", "address", Map.of("city", "Malmö"), "earlier", List.of(Map.of("city", "Lund")));
        assertEquals(List.of(), errors(DrefValidator.validateInstance(record, user)));

        domain.removeModel("Address");
        assertEquals(List.of("address unknownEmbeddedValue", "earlier[0] unknownEmbeddedValue"),
                errors(DrefValidator.validateInstance(record, user)));
        assertEquals(List.of("User.address unknownEmbeddedValue", "User.earlier unknownEmbeddedValue"), errors(domain.validate()));

        domain.addModel(address(FieldType.NUMBER));
        assertEquals(List.of("address.city type", "earlier[0].city type"), errors(DrefValidator.validateInstance(record, user)));
        assertEquals(List.of(), errors(domain.validate()));
    }

    @Test
    void aModelAloneIsCheckedWithTheValuesItWasGiven() {
        Map<String, Object> record = Map.of("id", "u-1", "address", Map.of("city", 5));
        DomainModel named = DomainModel.builder("User").display("{id} {address.city}").property(key())
                .property(Property.embedded("address", "Address").build()).build();
        assertEquals(List.of("address unknownEmbeddedValue"), errors(DrefValidator.validateInstance(record, named)));
        assertEquals(List.of(), errors(DrefValidator.validateInstance(Map.of("id", "u-1"), named)));
        assertTrue(DrefValidator.validateModel(named).isValid(), "Nothing can be said of the city without the model of the address.");

        DomainModel given = DomainModel.builder("User").display("{id} {address.town}").property(key())
                .property(Property.embedded("address", address(FieldType.STRING)).build()).build();
        assertEquals(List.of("address.city type"), errors(DrefValidator.validateInstance(record, given)));
        assertEquals(List.of("display unknownDisplayProperty"), errors(DrefValidator.validateModel(given)));
    }

    @Test
    void eachDomainChecksAModelWithItsOwnValues() {
        DomainModel user = DomainModel.builder("User").property(key())
                .property(Property.embedded("address", address(FieldType.BOOLEAN)).build()).build();
        DrefDomain texts = DrefDomain.builder("Texts").model(user).model(address(FieldType.STRING)).build();
        DrefDomain numbers = DrefDomain.builder("Numbers").model(user).model(address(FieldType.NUMBER)).build();
        Map<String, Object> record = Map.of("id", "u-1", "address", Map.of("city", "Malmö"));
        assertEquals(List.of(), errors(DrefValidator.validateInstance(record, texts.model("User"))));
        assertEquals(List.of("address.city type"), errors(DrefValidator.validateInstance(record, numbers.model("User"))));

        // They declare the same, wherever each finds its values.
        assertEquals(texts.model("User"), numbers.model("User"));
        assertEquals(user, numbers.model("User"));
        assertEquals(user.hashCode(), numbers.model("User").hashCode());
    }

    // ------------------------------------------------------------------ large documents

    /** {@code length} value models: each holds the next one twice, the last a number. */
    private static DrefDomain chain(int length) {
        return DrefDomain.from(ConformanceTest.chain(Map.of("length", length, "times", 2, "width", 1)));
    }

    @Test
    void aValueThatOpensOutTooFarIsRefusedAtOnce() {
        assertTimeoutPreemptively(Duration.ofSeconds(1), () -> {
            assertEquals(List.of(), errors(chain(10).validate())); // V1 opens out to 512 numbers
            DrefDomain large = chain(40);
            ValidationResult result = large.validate();
            assertEquals(30, result.errors().size(), "V31 opens out to 512 numbers, V30 to 1,024.");
            assertTrue(result.errors().stream().allMatch(e -> e.rule().equals("embeddedValueTooLarge")), () -> "Errors: " + result.errors());

            // A document nobody validated does not hang a check either.
            DomainModel first = large.model("V1");
            assertEquals(List.of(), errors(DrefValidator.validateInstance(Map.of("p1", Map.of(), "p2", Map.of("p1", Map.of())), first)));
            assertEquals(Sensitivity.INTERNAL, first.property("p1").effectiveSensitivity());
            assertEquals(List.of(), DrefCompatibility.diff(large, chain(40)));
        });
    }

    @Test
    void aLongChainOfValuesIsNoDeepCall() {
        List<Map<String, Object>> models = new ArrayList<>();
        int length = 5_000;
        for (int i = 1; i <= length; i++) {
            models.add(Map.of("name", "V" + i, "properties", List.of(
                    Map.of("name", "next", "type", "@V" + (i % length + 1), "rules", IMMUTABLE))));
        }
        assertTimeoutPreemptively(Duration.ofSeconds(5), () -> {
            DrefDomain ring = DrefDomain.from(Map.of("name", "Ring", "models", models));
            assertEquals(length, ring.validate().errors().stream().filter(e -> e.rule().equals("embeddedValueCycle")).count());
            assertEquals(Sensitivity.INTERNAL, ring.model("V1").property("next").effectiveSensitivity());
        });
    }

    // ------------------------------------------------------------------ what a value lends to its holder

    @Test
    void aValueIsAsSensitiveAsWhatIsInIt() {
        DrefDomain domain = DrefDomain.builder("Payments")
                .model(DomainModel.builder("Card")
                        .property(Property.builder("number", FieldType.STRING).immutable().sensitivity(Sensitivity.SECRET).build()).build())
                .model(DomainModel.builder("Method").property(Property.embedded("card", "Card").immutable().build()).build())
                .model(DomainModel.builder("Payment").property(key())
                        .property(Property.embedded("method", "Method").sensitivity(Sensitivity.PUBLIC).searchable(true).build()).build())
                .build();
        Property method = domain.model("Payment").property("method");
        assertEquals(Sensitivity.SECRET, method.effectiveSensitivity());
        assertFalse(method.effectiveSearchable());

        domain.removeModel("Card");
        assertEquals(Sensitivity.SECRET, method.effectiveSensitivity(), "What is in it is not known any more.");
    }

    @Test
    void aLabelAndAMappingReachIntoAValue() {
        DomainModel user = DomainModel.builder("User").display("{id}, {address.city}").property(key())
                .property(Property.embedded("address", "Address").build())
                .map(MappingDefinition.builder("CRM").field("ref", "id").field("addr", "address").field("town", "address.city").build())
                .build();
        DomainModel shop = DrefDomain.builder("Shop").model(user).model(address(FieldType.STRING)).build().model("User");

        Map<String, Object> addr = new HashMap<>(Map.of("city", "Lund", "zip", "222 22"));
        Map<String, Object> payload = Map.of("ref", "u-1", "addr", addr, "town", "Malmö");
        Map<String, Object> mapped = DrefMapper.map(payload, shop.mapping("CRM"), null, shop, null).target();
        assertEquals(Map.of("id", "u-1", "address", Map.of("city", "Malmö", "zip", "222 22")), mapped);
        assertEquals(Map.of("city", "Lund", "zip", "222 22"), addr, "The payload stays as it was.");
        assertEquals("u-1, Malmö", DrefDisplay.format(shop, mapped));

        record Address(String city) {}
        assertEquals("u-2, Lund", DrefDisplay.format(shop, Map.of("id", "u-2", "address", new Address("Lund"))));
        assertEquals("u-2, Lund", DrefDisplay.format("{id}, {address.city}", Map.of("id", "u-2", "address", new Address("Lund"))));

        // Without a model nothing tells a path from a name.
        assertEquals(Map.of("id", "u-1", "address", addr, "address.city", "Malmö"), DrefMapper.map(payload, shop.mapping("CRM")).target());
    }

    // ------------------------------------------------------------------ ephemeral

    @Test
    void anEphemeralPropertyIsPartOfTheLiveRecordOnly() {
        DomainModel delivery = deliveries().model("Delivery");
        assertNull(delivery.ephemeral());
        assertFalse(delivery.isEphemeral());
        assertFalse(delivery.property("id").effectiveEphemeral(delivery));
        assertTrue(delivery.property("vanPosition").effectiveEphemeral(delivery));

        Map<String, Object> stored = Map.of("id", "d-1", "stops", List.of(Map.of("street", "Storgatan 1", "at", Map.of("lat", 55.6))));
        assertEquals(List.of("vanPosition required", "stops[0].at.lon required"), errors(DrefValidator.validateInstance(stored, delivery)));
        assertEquals(List.of("stops[0].at.lon required"), errors(DrefValidator.validateInstance(stored, delivery.durable())));

        DomainModel report = deliveries().model("PositionReport");
        assertTrue(report.isEphemeral());
        assertTrue(report.property("sequence").effectiveEphemeral(report));
        assertEquals(List.of(), report.durable().properties());
        DomainModel user = DomainModel.builder("User").property(key()).build();
        assertSame(user, user.durable());
    }

    // ------------------------------------------------------------------ extensions and compatibility

    @Test
    void extensionsAreKeptAsTheyAreWritten() {
        DrefDomain domain = deliveries();
        assertEquals(Map.of("database", "deliveries", "keepDays", 90), domain.extensions().get("acme.storage"));
        assertEquals(Map.of("table", "delivery"), domain.model("Delivery").extensions().get("acme.storage"));
        assertEquals(Map.of("tag", 1), domain.model("Delivery").property("vanPosition").extensions().get("acme.wire"));

        DrefDomain built = DrefDomain.builder("Built").extension("acme.storage", Map.of()).extension("Storage", "deliveries").build();
        assertEquals(List.of("extensions extensionFormat"), errors(built.validate()));
        assertEquals("Storage", built.validate().errors().get(0).value());
    }

    @Test
    void aChangedExtensionIsUnknownUntilSomebodyJudgesIt() {
        DomainModel.Builder user = DomainModel.builder("User").property(key());
        DrefDomain before = DrefDomain.builder("Shop").model(user.extension("acme.storage", Map.of("table", "user", "ttl", 5)).build()).build();
        DrefDomain after = DrefDomain.builder("Shop").model(user.extension("acme.storage", Map.of("table", "user", "ttl", 9))
                .extension("acme.wire", Map.of("tag", 1)).build()).build();

        List<DrefCompatibility.Change> changes = DrefCompatibility.diff(before, after);
        assertEquals(List.of("UNKNOWN extensionChanged acme.storage", "UNKNOWN extensionChanged acme.wire"), said(changes));
        assertEquals("User", changes.get(0).model());
        assertNull(changes.get(0).property());
        assertFalse(DrefCompatibility.isCompatible(changes));

        DrefCompatibility.ExtensionJudge sameTable = (was, is) -> was != null && is != null && was.get("table").equals(is.get("table"))
                ? DrefCompatibility.Severity.NON_BREAKING : DrefCompatibility.Severity.BREAKING;
        DrefCompatibility.ExtensionJudge newIsFine = (was, is) -> was == null ? DrefCompatibility.Severity.NON_BREAKING : null;
        List<DrefCompatibility.Change> judged = DrefCompatibility.diff(before, after,
                Map.of("acme.storage", sameTable, "acme.wire", newIsFine));
        assertEquals(List.of("NON_BREAKING extensionChanged acme.storage", "NON_BREAKING extensionChanged acme.wire"), said(judged));
        assertTrue(DrefCompatibility.isCompatible(judged));
        // Back again, one was removed: this judge does not say what that means.
        assertEquals(List.of("NON_BREAKING extensionChanged acme.storage", "UNKNOWN extensionChanged acme.wire"),
                said(DrefCompatibility.diff(after, before, Map.of("acme.storage", sameTable, "acme.wire", newIsFine))));
    }

    @Test
    void aJudgeIsAskedAboutObjectsOnly() {
        DrefDomain before = DrefDomain.builder("Shop").extension("acme.storage", "table user").build();
        DrefDomain after = DrefDomain.builder("Shop").extension("acme.storage", Map.of("table", "user")).build();
        assertEquals(List.of("UNKNOWN extensionChanged acme.storage"), said(DrefCompatibility.diff(before, after,
                Map.of("acme.storage", (was, is) -> DrefCompatibility.Severity.NON_BREAKING))));
    }

    private static List<String> said(List<DrefCompatibility.Change> changes) {
        return changes.stream().map(c -> c.severity() + " " + c.code() + (c.extension() == null ? "" : " " + c.extension())).toList();
    }

    @Test
    void whatBecomesEphemeralBreaksAndABlockThatIsWrittenInAnotherOrderDoesNot() {
        DrefDomain before = deliveries();
        assertEquals(List.of(), DrefCompatibility.diff(before, deliveries()));

        DomainModel delivery = before.model("Delivery");
        DrefDomain after = deliveries();
        after.removeModel("Delivery");
        after.addModel(DomainModel.builder("Delivery").extensions(delivery.extensions())
                .property(Property.builder("id", FieldType.STRING).required(true).key(true).immutable(true).ephemeral(true).build())
                .property(delivery.property("vanPosition"))
                .property(delivery.property("stops"))
                .property(delivery.property("driverOnline"))
                .build());
        List<DrefCompatibility.Change> changes = DrefCompatibility.diff(before, after);
        assertEquals(List.of("BREAKING propertyMadeEphemeral"), said(changes));
        assertFalse(DrefCompatibility.isCompatible(changes));
    }
}
