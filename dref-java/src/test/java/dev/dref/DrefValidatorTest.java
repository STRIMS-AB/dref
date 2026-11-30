package dev.dref;

import dev.regl.Rule;
import dev.regl.RuleType;
import dev.regl.ValidationError;
import dev.regl.ValidationResult;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

public class DrefValidatorTest {

    @Test
    void validateDateFieldsWithPattern() {
        DomainModel model = DomainModel.builder("Event")
                .property(Property.builder("eventDate", FieldType.DATE).required(true).build())
                .property(Property.builder("startsAt", FieldType.DATETIME).required(true).build())
                .build();

        Formats formats = new Formats("YYYY-MM-DD", null, "YYYY-MM-DDTHH:mm:ssZ");

        // Valid instances
        Map<String, Object> validData = Map.of(
                "eventDate", "2026-10-02",
                "startsAt", "2026-10-02T12:00:00Z"
        );
        ValidationResult validResult = DrefValidator.validateInstance(validData, model, formats);
        assertTrue(validResult.isValid(), "Expected valid dates: " + validResult.errors());

        // Invalid date format
        Map<String, Object> invalidData = Map.of(
                "eventDate", "02-10-2026",
                "startsAt", "2026-10-02T12:00:00Z"
        );
        ValidationResult invalidResult = DrefValidator.validateInstance(invalidData, model, formats);
        assertFalse(invalidResult.isValid(), "Expected invalid date format to fail");
    }

    @Test
    void validateEpochFields() {
        DomainModel model = DomainModel.builder("Telemetry")
                .property(Property.builder("timestamp", FieldType.DATETIME).required(true).build())
                .build();

        Formats formats = new Formats(null, null, "epoch");

        Map<String, Object> validEpoch = Map.of("timestamp", 1700000000L);
        ValidationResult validResult = DrefValidator.validateInstance(validEpoch, model, formats);
        assertTrue(validResult.isValid(), "Expected valid epoch: " + validResult.errors());

        Map<String, Object> invalidEpochType = Map.of("timestamp", "not-a-number");
        ValidationResult invalidResult = DrefValidator.validateInstance(invalidEpochType, model, formats);
        assertFalse(invalidResult.isValid(), "Expected string on epoch field to fail");
    }

    /**
     * The single-property path must accept an epoch exactly as the instance path
     * does. It used to derive the regl target type separately and kept NUMBER after
     * regl moved the epoch rules to DATETIME, so this call failed to even build a
     * schema -- a divergence the instance-path test could not see.
     */
    @Test
    void validatePropertyAcceptsEpochAsInstanceDoes() {
        Property timestamp = Property.builder("timestamp", FieldType.DATETIME)
                .required(true).build();
        Formats formats = new Formats(null, null, "epoch");

        assertTrue(DrefValidator.validateProperty(1700000000L, timestamp, formats).isValid(),
                "a whole-number epoch is an instant, so the property path must accept it");

        ValidationResult outOfRange = DrefValidator.validateProperty(1.5, timestamp, formats);
        assertFalse(outOfRange.isValid(), "1.5 is neither a whole number nor an instant");

        assertFalse(DrefValidator.validateProperty("2026-10-02T12:00:00Z", timestamp, formats)
                        .isValid(),
                "an ISO string is not a declared epoch value");
    }

    @Test
    void validateIntegerIsAWholeNumberAndStillTakesNumberRules() {
        Property stock = Property.builder("stock", FieldType.INTEGER).required(true).build();

        assertTrue(DrefValidator.validateInstance(Map.of("stock", 0), modelWith(stock)).isValid());
        assertTrue(DrefValidator.validateInstance(Map.of("stock", 1.0), modelWith(stock)).isValid(),
                "1.0 is the same number as 1");
        assertTrue(DrefValidator.validateInstance(Map.of("stock", 2147483648L), modelWith(stock))
                        .isValid(),
                "above Integer.MAX_VALUE, so it arrives as a Long: the value is whole even when "
                        + "the Java class is not a boxed Integer");

        ValidationResult fractional = DrefValidator.validateInstance(Map.of("stock", 5.5), modelWith(stock));
        assertFalse(fractional.isValid(), "5.5 has a fractional part");
        assertFalse(DrefValidator.validateInstance(Map.of("stock", "5"), modelWith(stock)).isValid(),
                "a numeric string is a String, not an Integer");

        // The widening: a NUMBER magnitude rule still speaks about an Integer field.
        Property port = Property.builder("port", FieldType.INTEGER).required(true)
                .rules(List.of(new Rule(RuleType.LESS_THAN, 65536))).build();
        DomainModel model = DomainModel.builder("Telemetry").property(port).build();
        assertTrue(DrefValidator.validateInstance(Map.of("port", 8080), model).isValid());
        assertFalse(DrefValidator.validateInstance(Map.of("port", 70000), model).isValid());
    }

    @Test
    void ruleSeverityWarnDemotesToWarning() {
        Property email = Property.builder("email", FieldType.STRING).required(true)
                .rules(List.of(new Rule(RuleType.EMAIL, null))).build();
        DomainModel model = DomainModel.builder("Contact").property(email).build();

        // No severity: blocking.
        assertFalse(DrefValidator.validateInstance(Map.of("email", "nope"), model).isValid());

        // severity: warn -- the same rule, demoted, which is what DrefRule.severity means.
        Property warned = Property.builder("email", FieldType.STRING).required(true)
                .rules(List.of(new Rule(RuleType.EMAIL, null, true))).build();
        ValidationResult result = DrefValidator.validateInstance(Map.of("email", "nope"),
                DomainModel.builder("Contact").property(warned).build());
        assertTrue(result.isValid(), "a warn-severity failure never blocks");
        assertEquals(1, result.warnings().size());
        assertEquals(0, result.errors().size());
    }

    @Test
    void ruleSeverityMustBeErrorOrWarn() {
        assertThrows(IllegalArgumentException.class, () -> DrefDomain.from(Map.of(
                "name", "D",
                "models", List.of(Map.of(
                        "name", "M",
                        "properties", List.of(Map.of(
                                "name", "p",
                                "type", "String",
                                "rules", List.of(Map.of("type", "email", "severity", "soft")))))))));
    }

    private static DomainModel modelWith(Property property) {
        return DomainModel.builder("M").property(property).build();
    }

    @Test
    void validateDomainWithCustomFields() {
        Map<String, Object> domainMap = Map.of(
                "name", "IdentityDomain",
                "defaults", Map.of(
                        "fields", Map.of(
                                "EmailStr", Map.of(
                                        "type", "string",
                                        "rules", List.of(
                                                Map.of("type", "email")
                                        )
                                )
                        )
                ),
                "models", List.of(
                        Map.of(
                                "name", "User",
                                "properties", List.of(
                                        Map.of(
                                                "name", "email",
                                                "type", "EmailStr",
                                                "required", true
                                        )
                                )
                        )
                )
        );

        DrefDomain domain = DrefDomain.from(domainMap);
        DomainModel userModel = domain.model("User");
        assertNotNull(userModel);

        Map<String, Object> validUser = Map.of("email", "alice@example.com");
        ValidationResult validResult = DrefValidator.validateInstance(validUser, userModel);
        assertTrue(validResult.isValid(), "Expected valid email: " + validResult.errors());

        Map<String, Object> invalidUser = Map.of("email", "not-an-email");
        ValidationResult invalidResult = DrefValidator.validateInstance(invalidUser, userModel);
        assertFalse(invalidResult.isValid(), "Expected invalid email to fail");
    }

    @Test
    void validateDateRulesInProperties() {
        Property property = Property.builder("expiryDate", FieldType.STRING)
                .addRule(new Rule(RuleType.ISO_DATE))
                .build();

        ValidationResult validRes = DrefValidator.validateProperty("2026-12-31", property);
        assertTrue(validRes.isValid(), "Expected ISO date to pass: " + validRes.errors());

        ValidationResult invalidRes = DrefValidator.validateProperty("2026/12/31", property);
        assertFalse(invalidRes.isValid(), "Expected non-ISO date to fail");
    }

    // ------------------------------------------------------------------ rules that cannot run (§4.7)

    private static DomainModel customer(Map<String, Object>... rules) {
        return DrefDomain.from(Map.of("name", "shop", "models", List.of(Map.of("name", "Customer", "properties", List.of(
                Map.of("name", "id", "type", "String", "key", true, "rules", List.of(rules))))))).model("Customer");
    }

    private static List<String> report(ValidationResult result) {
        return result.errors().stream().map(e -> e.field() + " " + e.rule() + " " + e.value() + ": " + e.message()).toList();
    }

    @Test
    @SuppressWarnings("unchecked")
    void aRuleThatCannotRunIsReportedByTheModel() {
        assertEquals(List.of("id unknownRule patern: No rule evaluator registered for code: patern — register a custom "
                        + "evaluator via RuleEvaluators.register(…)."),
                report(DrefValidator.validateModel(customer(Map.of("type", "patern", "param", "x")))));
        assertEquals(List.of("id ruleType positive: Field declares type STRING but rule 'positive' targets NUMBER."),
                report(DrefValidator.validateModel(customer(Map.of("type", "positive")))));
        assertEquals(List.of("id rulePattern pattern: Unclosed character class near index 6"),
                report(DrefValidator.validateModel(customer(Map.of("type", "pattern", "param", "([[a-z]")))));
        assertEquals(List.of("id rulePattern pattern: Regex pattern is longer than 1000 characters."),
                report(DrefValidator.validateModel(customer(Map.of("type", "pattern", "param", "a".repeat(1001))))));
        assertTrue(DrefValidator.validateModel(customer(Map.of("type", "pattern", "param", "^cus_[a-z0-9]{4,24}$"),
                Map.of("type", "maxLength", "param", 28), Map.of("type", "enum", "param", List.of("cus_1")))).isValid());
    }

    @Test
    void aRuleThatCannotRunIsReportedOnEveryPropertyThatCarriesIt() {
        DrefDomain d = DrefDomain.from(Map.of("name", "shop",
                "defaults", Map.of("fields", Map.of("customerId", Map.of("type", "String", "rules", List.of(Map.of("type", "positive"))))),
                "models", List.of(
                        Map.of("name", "Customer", "properties", List.of(Map.of("name", "id", "type", "customerId", "key", true))),
                        Map.of("name", "Order", "properties", List.of(
                                Map.of("name", "id", "type", "Integer", "key", true, "rules", List.of(Map.of("type", "trimmed"))),
                                Map.of("name", "customer", "type", "#Customer"))))));
        assertEquals(List.of(
                        "id ruleType positive: Field declares type STRING but rule 'positive' targets NUMBER.",
                        "id ruleType trimmed: Field declares type INTEGER but rule 'trimmed' targets STRING.",
                        "customer ruleType positive: Field declares type STRING but rule 'positive' targets NUMBER."),
                report(d.validate()), "the field type's rule on its property, the key's on its reference");
    }

    @Test
    void aListsRulesRunOnTheListAndTheOthersOnEachElement() {
        DrefDomain d = DrefDomain.from(Map.of("name", "shop", "models", List.of(Map.of("name", "Customer", "properties", List.of(
                Map.of("name", "id", "type", "String", "key", true, "rules", List.of(Map.of("type", "unique"))),
                Map.of("name", "tags", "type", "String", "list", true, "rules", List.of(
                        Map.of("type", "range", "param", Map.of("min", 1, "max", 2)), Map.of("type", "unique"), Map.of("type", "trimmed"))))))));
        assertEquals(List.of("id ruleType unique: Field declares type STRING but rule 'unique' targets LIST."), report(d.validate()));

        DomainModel customer = d.model("Customer");
        Property tags = customer.properties().get(1);
        assertTrue(DrefValidator.validateProperty(List.of("a", "b"), tags).isValid());
        assertEquals(List.of("tags"), DrefValidator.validateProperty(List.of(), tags).errors().stream().map(ValidationError::field).toList(),
                "range: at least one");
        assertFalse(DrefValidator.validateProperty(List.of("a", "a"), tags).isValid(), "unique");
        assertFalse(DrefValidator.validateProperty(List.of("a", "b", "c"), tags).isValid(), "range: at most two");
        assertFalse(DrefValidator.validateProperty(List.of(" a"), tags).isValid(), "trimmed, on each element");
    }

    @Test
    void anEpochFormatTakesTheRulesOfAnInstant() {
        Map<String, Object> event = Map.of("name", "Event", "properties", List.of(
                Map.of("name", "id", "type", "String", "key", true),
                Map.of("name", "at", "type", "DateTime", "rules", List.of(Map.of("type", "after", "param", "2026-01-01T00:00:00Z"))),
                Map.of("name", "seen", "type", "DateTime", "rules", List.of(Map.of("type", "epoch")))));
        DrefDomain iso = DrefDomain.from(Map.of("name", "events", "models", List.of(event)));
        assertEquals(List.of("seen ruleType epoch: Field declares type STRING but rule 'epoch' targets DATETIME."),
                report(iso.validate()), "a DateTime is a text unless its format is epoch");

        DrefDomain epoch = DrefDomain.from(Map.of("name", "events", "defaults", Map.of("formats", Map.of("dateTime", "epoch")),
                "models", List.of(event)));
        assertEquals(List.of("at ruleType after: Field declares type DATETIME but rule 'after' targets STRING."),
                report(epoch.validate()), "the domain's formats apply");
        assertEquals(List.of("seen ruleType epoch: Field declares type STRING but rule 'epoch' targets DATETIME."),
                report(DrefValidator.validateModel(epoch.model("Event"))), "a model alone has no formats");
    }

    @Test
    void aPatternNamingASiblingIsNotARegularExpression() {
        DomainModel m = DrefDomain.from(Map.of("name", "shop", "models", List.of(Map.of("name", "Code", "properties", List.of(
                Map.of("name", "id", "type", "String", "key", true, "rules", List.of(Map.of("type", "pattern", "param", "$shape"))),
                Map.of("name", "shape", "type", "String")))))).model("Code");
        assertTrue(DrefValidator.validateModel(m).isValid(), DrefValidator.validateModel(m).errors().toString());
    }

    private static List<String> messages(ValidationResult result) {
        return result.errors().stream().map(e -> e.field() + ": " + e.message()).toList();
    }

    @Test
    void aDateTimeInTheIsoFormMayCarryAFractionOfASecond() {
        Property at = Property.builder("at", FieldType.DATETIME).build();
        // The ISO form by default, and the same form declared
        for (Formats formats : List.of(Formats.ISO, new Formats(null, null, null),
                new Formats("YYYY-MM-DD", "HH:mm:ss", "YYYY-MM-DDTHH:mm:ssZ"))) {
            for (String value : List.of("2026-11-30T09:15:00Z", "2026-11-30T09:15:00.000Z", "2026-11-30T09:15:00.2Z",
                    "2026-11-30T09:15:00.123456Z", "2026-11-30T09:15:00.123456789Z")) {
                ValidationResult result = DrefValidator.validateProperty(value, at, formats);
                assertTrue(result.isValid(), value + ": " + result.errors());
                assertTrue(formats.matches(FieldType.DATETIME, value), value);
            }
            for (String other : List.of("2026-11-30T09:15:00.Z", "2026-11-30T09:15:00.1234567890Z",
                    "2026-11-30T09:15:00.250+01:00", "2026-11-30T09:15:00.250", "2026-11-30T09:15.250Z",
                    "2026-13-40T09:15:00.250Z", "2026-11-30T25:15:00.250Z", "2026-11-30 09:15:00.250Z")) {
                assertFalse(DrefValidator.validateProperty(other, at, formats).isValid(), other);
                assertFalse(formats.matches(FieldType.DATETIME, other), other);
            }
            assertEquals(List.of("at: Value '2026-11-30T09:15:00.250+01:00' does not match date format 'YYYY-MM-DDTHH:mm:ssZ'."),
                    messages(DrefValidator.validateProperty("2026-11-30T09:15:00.250+01:00", at, formats)),
                    "the refusal quotes the value as it was sent");
        }
        assertTrue(DrefValidator.validateProperty("2026-11-30T09:15:00.250Z", at, new Formats("iso8601", "iso8601", "iso8601")).isValid(),
                "under the named form too");
    }

    @Test
    void aTimeAndADateTakeNoFraction() {
        Property opens = Property.builder("opens", FieldType.TIME).build();
        Property day = Property.builder("day", FieldType.DATE).build();
        assertTrue(DrefValidator.validateProperty("09:15:00", opens, Formats.ISO).isValid());
        assertEquals(List.of("opens: Value '09:15:00.250' does not match date format 'HH:mm:ss'."),
                messages(DrefValidator.validateProperty("09:15:00.250", opens, Formats.ISO)));
        assertFalse(Formats.ISO.matches(FieldType.TIME, "09:15:00.250"));
        assertTrue(DrefValidator.validateProperty("2026-11-30", day, Formats.ISO).isValid());
        assertFalse(DrefValidator.validateProperty("2026-11-30T09:15:00.250Z", day, Formats.ISO).isValid());
        // Only the ISO form: another format of a DateTime is read to the second
        Property at = Property.builder("at", FieldType.DATETIME).build();
        Formats spaced = new Formats(null, null, "YYYY-MM-DD HH:mm:ss");
        assertTrue(DrefValidator.validateProperty("2026-11-30 09:15:00", at, spaced).isValid());
        assertFalse(DrefValidator.validateProperty("2026-11-30 09:15:00.250", at, spaced).isValid());
    }

    @Test
    void aFractionIsCheckedInAnInstanceAndOnEachElementOfAList() {
        DomainModel entry = DomainModel.builder("Entry")
                .property(Property.builder("at", FieldType.DATETIME).required(true).build())
                .property(Property.builder("seen", FieldType.DATETIME).list(true).build())
                .build();
        Map<String, Object> sent = Map.of("at", "2026-11-30T09:15:00.250Z",
                "seen", List.of("2026-11-30T09:15:00Z", "2026-11-30T09:16:00.500Z"));
        ValidationResult result = DrefValidator.validateInstance(sent, entry, Formats.ISO);
        assertTrue(result.isValid(), result.errors().toString());

        ValidationResult refused = DrefValidator.validateInstance(Map.of("at", "2026-11-30T09:15:00.250Z",
                "seen", List.of("2026-11-30T09:15:00Z", "2026-11-30T09:16:00.Z")), entry, Formats.ISO);
        assertEquals(1, refused.errors().size(), refused.errors().toString());
        assertEquals("Value '2026-11-30T09:16:00.Z' does not match date format 'YYYY-MM-DDTHH:mm:ssZ'.",
                refused.errors().get(0).message());
    }

    @Test
    void formatsParseReadsTheFraction() {
        assertEquals(java.time.LocalDateTime.of(2026, 11, 30, 9, 15, 0, 250_000_000),
                Formats.ISO.parse(FieldType.DATETIME, "2026-11-30T09:15:00.250Z"));
        assertEquals(java.time.LocalDateTime.of(2026, 11, 30, 9, 15, 0, 123_456_789),
                new Formats(null, null, "iso8601").parse(FieldType.DATETIME, "2026-11-30T09:15:00.123456789Z"));
        assertEquals(java.time.LocalDateTime.of(2026, 11, 30, 9, 15), Formats.ISO.parse(FieldType.DATETIME, "2026-11-30T09:15:00Z"));
        assertEquals(java.time.LocalDate.of(2026, 11, 30), Formats.ISO.parse(FieldType.DATE, "2026-11-30"));
        assertEquals(java.time.LocalTime.of(9, 15), Formats.ISO.parse(FieldType.TIME, "09:15:00"));
        assertThrows(java.time.format.DateTimeParseException.class, () -> Formats.ISO.parse(FieldType.TIME, "09:15:00.250"));
        assertThrows(java.time.format.DateTimeParseException.class, () -> Formats.ISO.parse(FieldType.DATETIME, "2026-11-30T09:15:00.Z"));
        // A DateTime whose format is a date alone is still read as a date
        assertEquals(java.time.LocalDate.of(2026, 11, 30), new Formats(null, null, "DD/MM/YYYY").parse(FieldType.DATETIME, "30/11/2026"));
    }
}
