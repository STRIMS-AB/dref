package dev.dref;

import dev.regl.ValidationResult;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

public class DrefMapperTest {

    private static final String STRIPE_PAYMENT_ID = "pi_3NabcDEFxyz";

    private MappingDefinition stripePaymentIntentMapping() {
        return MappingDefinition.builder("Stripe PaymentIntent")
                .provider("Stripe")
                .version("1.0.0")
                .description("Map a Stripe PaymentIntent object onto the DRef external PaymentIntent.")
                .field("id")
                .field("status")
                .field("order_id", "orderId")
                .field("payment_method", "paymentMethodId")
                .field("amount", List.of(new Transform(TransformType.DIVIDE, 100)))
                .field("currency", List.of(new Transform(TransformType.UPPER_CASE)))
                .field("description", List.of(new Transform(TransformType.TRIM)))
                .field("created", "createdAt", List.of(new Transform(TransformType.FORMAT_DATE, "unix")))
                .build();
    }

    @Test
    void mapsConciseOneToOneAndTransformChains() {
        Map<String, Object> source = newLinkedHashMap(
                "id", STRIPE_PAYMENT_ID,
                "amount", 1099,
                "currency", "usd",
                "description", "  Chromecast  ",
                "status", "succeeded",
                "order_id", "ord_12",
                "payment_method", "pm_987",
                "created", 1699899982L);

        MappingResult result = DrefMapper.map(source, stripePaymentIntentMapping());

        assertTrue(result.isValid(), "Mapping should succeed: " + result.errors());
        assertNotNull(result.target());
        assertEquals(STRIPE_PAYMENT_ID, result.target().get("id"));
        assertEquals(10.99, (Double) result.target().get("amount"), 0.0001);
        assertEquals("USD", result.target().get("currency"));
        assertEquals("Chromecast", result.target().get("description"));
        assertEquals("succeeded", result.target().get("status"));
        assertEquals("ord_12", result.target().get("orderId"));
        assertEquals("pm_987", result.target().get("paymentMethodId"));
        assertEquals("2023-11-13T18:26:22Z", result.target().get("createdAt"));
    }

    @Test
    void formatDateEmitsTargetModelOrDomainFormat() {
        MappingDefinition mapping = MappingDefinition.builder("Epoch Row")
                .field("created", "createdAt", List.of(new Transform(TransformType.FORMAT_DATE, "unix")))
                .build();

        // No context -> standard ISO dateTime
        assertEquals("2023-11-13T18:26:22Z",
                DrefMapper.map(Map.of("created", 1699899982L), mapping).target().get("createdAt"));

        // Domain formats by field type
        Formats formats = new Formats("DD/MM/YYYY", "HH:mm", "DD-MM-YYYY HH:mm:ss");
        DomainModel target = new DomainModel("Row", ModelAuthority.EXTERNAL, null, null,
                List.of(Property.builder("createdAt", FieldType.DATETIME).build()));
        assertEquals("13-11-2023 18:26:22",
                DrefMapper.map(Map.of("created", 1699899982L), mapping, null, target, formats).target().get("createdAt"));

        // Date-typed property selects the domain date format
        DomainModel dateOnly = new DomainModel("Row", ModelAuthority.EXTERNAL, null, null,
                List.of(Property.builder("createdAt", FieldType.DATE).build()));
        assertEquals("13/11/2023",
                DrefMapper.map(Map.of("created", 1699899982L), mapping, null, dateOnly, formats).target().get("createdAt"));
    }

    @Test
    void formatDateParsesSourcePatternsAndMillisEpochs() {
        MappingDefinition mapping = MappingDefinition.builder("Legacy Row")
                .field("created_at", "createdAt", List.of(new Transform(TransformType.FORMAT_DATE, "unix")))
                .field("when", "when", List.of(new Transform(TransformType.FORMAT_DATE, "YYYY/MM/DD")))
                .field("stamp_ms", "stamp", List.of(new Transform(TransformType.FORMAT_DATE, "unix")))
                .build();

        MappingResult result = DrefMapper.map(newLinkedHashMap(
                "created_at", "1699899982",
                "when", "2023/11/13",
                "stamp_ms", 1699899982000L), mapping);

        assertEquals("2023-11-13T18:26:22Z", result.target().get("createdAt"));
        assertEquals("2023-11-13T00:00:00Z", result.target().get("when"));
        assertEquals("2023-11-13T18:26:22Z", result.target().get("stamp"));
    }

    @Test
    void formatDateEmitsNamedEpochAndIso8601Outputs() {
        MappingDefinition mapping = MappingDefinition.builder("Epoch Row")
                .field("created", "createdAt", List.of(new Transform(TransformType.FORMAT_DATE, "unix")))
                .build();
        DomainModel target = new DomainModel("Row", ModelAuthority.EXTERNAL, null, null,
                List.of(Property.builder("createdAt", FieldType.DATETIME).build()));

        // dateTime 'epoch' -> whole-number seconds
        assertEquals(Long.valueOf(1699899982L),
                (Long) DrefMapper.map(Map.of("created", 1699899982L), mapping, null, target,
                        new Formats("iso8601", "iso8601", "epoch")).target().get("createdAt"));

        // dateTime 'epochMillis' -> whole-number milliseconds
        assertEquals(Long.valueOf(1699899982000L),
                (Long) DrefMapper.map(Map.of("created", 1699899982L), mapping, null, target,
                        new Formats("iso8601", "iso8601", "epochMillis")).target().get("createdAt"));

        // dateTime 'iso8601' -> that value kind's ISO pattern string
        assertEquals("2023-11-13T18:26:22Z",
                DrefMapper.map(Map.of("created", 1699899982L), mapping, null, target,
                        new Formats("iso8601", "iso8601", "iso8601")).target().get("createdAt"));

        // date-only target resolves the date slot of iso8601
        DomainModel dateOnly = new DomainModel("Row", ModelAuthority.EXTERNAL, null, null,
                List.of(Property.builder("createdAt", FieldType.DATE).build()));
        assertEquals("2023-11-13",
                DrefMapper.map(Map.of("created", 1699899982L), mapping, null, dateOnly,
                        new Formats("iso8601", "iso8601", "iso8601")).target().get("createdAt"));
    }

    @Test
    void identityMappingKeepsSourceNameWhenToUnspecified() {
        FieldMapping identity = FieldMapping.builder("email").build();
        assertEquals("email", identity.targetProperty());
        assertEquals("contactEmail", FieldMapping.builder("email").to("contactEmail").build().targetProperty());
    }

    @Test
    void mapsForeignPayloadWithoutValidatingIt() {
        Map<String, Object> badPayload = newLinkedHashMap(
                "id", "cus_123",   // wrong prefix — would fail a source-model validation
                "amount", -5,       // negative amount — would fail a source-model validation
                "currency", "USD",
                "status", "succeeded",
                "order_id", "ord_1",
                "created", 1699899982L);

        MappingResult result = DrefMapper.map(badPayload, stripePaymentIntentMapping());

        assertTrue(result.isValid(), "The mapper must not validate the incoming object: " + result.errors());
        assertEquals("cus_123", result.target().get("id"));
        assertEquals(-0.05, (Double) result.target().get("amount"), 0.0001);
    }

    @Test
    void nullForeignPayloadIsRejected() {
        MappingResult result = DrefMapper.map(null, stripePaymentIntentMapping());
        assertFalse(result.isValid());
        assertNull(result.target());
    }

    @Test
    void appliesCustomLambdasThroughResolver() {
        MappingDefinition mapping = MappingDefinition.builder("Acme Event")
                .field("product_code", "productCode", List.of(new Transform(TransformType.CUSTOM, "com.acme.slug")))
                .build();

        Map<String, Object> source = Map.of("product_code", "  Widget Pro  ");
        MappingResult result = DrefMapper.map(source, mapping, reference -> {
            assertEquals("com.acme.slug", reference);
            return s -> String.valueOf(s).toUpperCase(Locale.ROOT);
        });

        assertTrue(result.isValid(), "Mapping should succeed: " + result.errors());
        assertEquals("  WIDGET PRO  ", result.target().get("productCode"));
    }

    @Test
    void customWithoutResolverIsRejected() {
        MappingDefinition mapping = MappingDefinition.builder("Acme Event")
                .field("code", List.of(new Transform(TransformType.CUSTOM, "com.acme.magic")))
                .build();

        assertThrows(IllegalArgumentException.class,
                () -> DrefMapper.map(Map.of("code", "x"), mapping));
    }

    @Test
    void defaultAndConstantFillMissingForeignValues() {
        MappingDefinition mapping = MappingDefinition.builder("Legacy Row")
                .field("email", List.of(new Transform(TransformType.DEFAULT, "unknown@example.com")))
                .field("source", List.of(new Transform(TransformType.CONSTANT, "legacy-import")))
                .build();

        MappingResult result = DrefMapper.map(Map.of(), mapping);

        assertTrue(result.isValid(), "Mapping should succeed: " + result.errors());
        assertEquals("unknown@example.com", result.target().get("email"));
        assertEquals("legacy-import", result.target().get("source"));
    }

    @Test
    void multiFieldFromJoinsSourceValues() {
        MappingDefinition mapping = MappingDefinition.builder("Contact Row")
                .field(FieldMapping.multiFrom("first_name", "last_name")
                        .to("fullName")
                        .add(TransformType.JOIN, " ")
                        .build())
                .build();

        MappingResult result = DrefMapper.map(newLinkedHashMap(
                "first_name", "Ada",
                "last_name", "Lovelace"), mapping);

        assertTrue(result.isValid(), "Mapping should succeed: " + result.errors());
        assertEquals("Ada Lovelace", result.target().get("fullName"));
    }

    @Test
    void multiFieldFromSkipsAbsentSourcesAndDefaultsToNull() {
        MappingDefinition mapping = MappingDefinition.builder("Contact Row")
                .field(FieldMapping.multiFrom("first_name", "nickname")
                        .to("displayName")
                        .add(TransformType.JOIN, " ")
                        .build())
                .build();

        // A missing source is skipped by the join
        assertEquals("Ada", DrefMapper.map(Map.of("first_name", "Ada"), mapping).target().get("displayName"));

        // When no source is present the value is null and the chain passes it through
        MappingResult none = DrefMapper.map(Map.of(), mapping);
        assertTrue(none.isValid());
        assertNull(none.target().get("displayName"));
    }

    @Test
    void multiFieldWithoutTransformCopiesPresentValuesAsList() {
        MappingDefinition mapping = MappingDefinition.builder("Profile Row")
                .multiField("tags", "hobbies", "interests")
                .build();

        MappingResult result = DrefMapper.map(newLinkedHashMap(
                "hobbies", "chess",
                "interests", "math"), mapping);

        assertTrue(result.isValid(), "Mapping should succeed: " + result.errors());
        assertEquals(List.of("chess", "math"), result.target().get("tags"));
    }

    @Test
    void multiFieldRequiresTargetAndNonBlankSources() {
        assertThrows(IllegalArgumentException.class,
                () -> FieldMapping.multiFrom("a", "b").build(),
                "A multi-field mapping requires a 'to' target property");
        assertThrows(IllegalArgumentException.class,
                () -> FieldMapping.multiFrom("a", " ").to("x").build(),
                "'fromFields' entries must be non-blank");
    }

    @Test
    void duplicateSourceFieldsAcrossMappingsAreDetected() {
        MappingDefinition mapping = MappingDefinition.builder("Dup")
                .field("a", "x", List.of())
                .field(FieldMapping.multiFrom("a", "b").to("y").build())
                .build();

        ValidationResult result = DrefValidator.validateMappingDefinition(mapping);
        assertFalse(result.isValid());
        assertTrue(result.errors().stream().anyMatch(e -> "duplicateFrom".equals(e.rule())));
    }

    @Test
    void formatDateReadsAFractionOfASecondOnTheIsoForm() {
        Transform fromIso = new Transform(TransformType.FORMAT_DATE, "");
        assertEquals("2026-11-30T09:15:00Z", DrefMapper.applyTransform("2026-11-30T09:15:00.250Z", fromIso));
        assertEquals("2026-11-30T09:15:00Z", DrefMapper.applyTransform("2026-11-30T09:15:00.123456789Z", fromIso));
        assertEquals("2026-11-30T09:15:00Z", DrefMapper.applyTransform("2026-11-30T09:15:00Z", fromIso));
        // What is not in the form is left as it came
        assertEquals("2026-11-30T09:15:00.Z", DrefMapper.applyTransform("2026-11-30T09:15:00.Z", fromIso));
        assertEquals("2026-11-30T09:15:00.250+01:00", DrefMapper.applyTransform("2026-11-30T09:15:00.250+01:00", fromIso));

        // Into the target's own formats: a date, and a date-time written another way
        MappingDefinition mapping = MappingDefinition.builder("Reading")
                .field("at", "day", List.of(fromIso))
                .field("at", "seenAt", List.of(fromIso))
                .build();
        DomainModel target = new DomainModel("Row", ModelAuthority.EXTERNAL, null, null, List.of(
                Property.builder("day", FieldType.DATE).build(), Property.builder("seenAt", FieldType.DATETIME).build()));
        Map<String, Object> row = DrefMapper.map(Map.of("at", "2026-11-30T09:15:00.250Z"), mapping, null, target,
                new Formats("YYYY-MM-DD", null, "DD/MM/YYYY HH:mm:ss")).target();
        assertEquals("2026-11-30", row.get("day"));
        assertEquals("30/11/2026 09:15:00", row.get("seenAt"));
    }

    @Test
    void theParameterOfATransformIsCheckedWhenItIsMade() {
        for (Object wrong : new Object[] {null, "x", Map.of(), Map.of("pattern", ""), Map.of("pattern", "a", "replacement", 1)}) {
            assertThrows(IllegalArgumentException.class, () -> new Transform(TransformType.REPLACE, wrong), String.valueOf(wrong));
        }
        for (Object wrong : new Object[] {null, 3, Map.of("start", -1), Map.of("start", 0.5), Map.of("start", 0, "end", "4")}) {
            assertThrows(IllegalArgumentException.class, () -> new Transform(TransformType.SUBSTRING, wrong), String.valueOf(wrong));
        }
        assertEquals("Transform 'roundTo' requires a whole number of decimals.",
                assertThrows(IllegalArgumentException.class, () -> new Transform(TransformType.ROUND_TO, 1.5)).getMessage());
        assertThrows(IllegalArgumentException.class, () -> new Transform(TransformType.MULTIPLY, Double.NaN));
        assertThrows(IllegalArgumentException.class, () -> new Transform(TransformType.TRIM, "x"));

        assertEquals("b.b", DrefMapper.applyTransform("a.a", new Transform(TransformType.REPLACE, Map.of("pattern", "a", "replacement", "b"))));
        assertEquals("..", DrefMapper.applyTransform("a.a.", new Transform(TransformType.REPLACE, Map.of("pattern", "a"))));
        assertEquals("cd", DrefMapper.applyTransform("abcd", new Transform(TransformType.SUBSTRING, Map.of("start", 2.0, "end", 9_000_000_000L))));
        assertEquals("", DrefMapper.applyTransform("abcd", new Transform(TransformType.SUBSTRING, Map.of("start", 7))));
    }

    @Test
    void aNumberMayBeOfAnyClass() {
        for (Number price : new Number[] {1999, 1999L, 1999.0, new BigDecimal("1999.00"), BigInteger.valueOf(1999)}) {
            assertEquals(19.99, DrefMapper.applyTransform(price, new Transform(TransformType.DIVIDE, 100)));
            assertEquals("1999", DrefMapper.applyTransform(price, new Transform(TransformType.TO_STRING)));
            assertEquals(true, DrefMapper.applyTransform(price, new Transform(TransformType.TO_BOOLEAN)));
            assertEquals("1970-01-01T00:33:19Z", DrefMapper.applyTransform(price, new Transform(TransformType.FORMAT_DATE, "unix")));
        }
        assertEquals("1999 + 0.1", DrefMapper.applyTransform(List.of(1999.0, 0.1), new Transform(TransformType.JOIN, " + ")));
        assertEquals("12345678901234567890", DrefMapper.applyTransform(new BigInteger("12345678901234567890"), new Transform(TransformType.TO_STRING)));
        assertEquals(1e308, DrefMapper.applyTransform(1e308, new Transform(TransformType.MULTIPLY, 100)), "no number is that large");
    }

    @Test
    void aTargetInsideAValueNeedsTheNameOfTheValueOnly() {
        DomainModel user = DomainModel.builder("User")
                .property(Property.embedded("address", "Address").build())
                .property(Property.builder("home.city", FieldType.STRING).build())
                .build();
        MappingDefinition mapping = MappingDefinition.builder("CRM").field("town", "address.city").field("home", "home.city").build();
        assertEquals(Map.of("address", Map.of("city", "Lund"), "home.city", "Malmö"),
                DrefMapper.map(Map.of("town", "Lund", "home", "Malmö"), mapping, null, user, null).target(), "a name may hold a dot");
        assertEquals(newLinkedHashMap("home.city", null), DrefMapper.map(Map.of(), mapping, null, user, null).target(),
                "a payload without an address makes none");
    }

    private static Map<String, Object> newLinkedHashMap(Object... kv) {
        Map<String, Object> map = new java.util.LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) {
            map.put((String) kv[i], kv[i + 1]);
        }
        return map;
    }
}