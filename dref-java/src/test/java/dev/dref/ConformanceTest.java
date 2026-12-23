package dev.dref;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.regl.ValidationError;
import dev.regl.ValidationResult;
import org.junit.jupiter.api.DynamicContainer;
import org.junit.jupiter.api.DynamicNode;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.TestFactory;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Function;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Runs the shared cases of the specification ({@code dref-spec/conformance}, whose README says how a case is written).
 * What this class does not know in a case fails, so that no new kind of case passes unread.
 */
class ConformanceTest {

    private static final Path CASES = Path.of("..", "dref-spec", "conformance");
    private static final Duration LIMIT = Duration.ofSeconds(2);

    /** What a case holds beside its name, its question, its domain and the expected answer. */
    private static final Map<String, Set<String>> QUESTIONS = Map.of(
            "validateDomain", Set.of("mayRefuse"),
            "validateInstance", Set.of("model", "data", "stored", "mayRefuse"),
            "validateWrite", Set.of("model", "data", "writer", "previous", "requireUnowned"),
            "compatibility", Set.of("after", "judges"),
            "mapping", Set.of("model", "mapping", "data", "withoutModel"),
            "display", Set.of("model", "data"),
            "effectiveSensitivity", Set.of("model", "mayRefuse"),
            "durable", Set.of("model"),
            "classification", Set.of());

    /** JSON has one kind of number and Java several. Which one a reader picks makes no difference to an answer. */
    private static final Map<String, Function<JsonNode, Number>> NUMBERS = new LinkedHashMap<>();
    static {
        NUMBERS.put("numbers as Jackson reads them", JsonNode::numberValue);
        NUMBERS.put("each number a double", JsonNode::doubleValue);
        NUMBERS.put("each number a decimal or a big integer", node ->
                node.isIntegralNumber() ? node.bigIntegerValue() : new BigDecimal(node.asText()));
    }

    @TestFactory
    Stream<DynamicNode> sharedCases() throws IOException {
        assertTrue(Files.isDirectory(CASES), () -> "The shared cases are not there: " + CASES.toAbsolutePath().normalize());
        List<Path> files;
        try (Stream<Path> found = Files.list(CASES)) {
            files = found.filter(file -> file.toString().endsWith(".json")).sorted().toList();
        }
        assertFalse(files.isEmpty(), "There is no file of shared cases.");
        return files.stream().map(file -> DynamicContainer.dynamicContainer(file.getFileName().toString(),
                NUMBERS.entrySet().stream().map(kind -> DynamicContainer.dynamicContainer(kind.getKey(),
                        cases(file, kind.getValue())))));
    }

    private static Stream<DynamicTest> cases(Path file, Function<JsonNode, Number> numbers) {
        JsonNode tree;
        try {
            tree = new ObjectMapper().readTree(file.toFile());
        } catch (IOException e) {
            throw new IllegalStateException("Cannot read " + file + ".", e);
        }
        Map<String, Object> content = object(java(tree, numbers));
        only(content, Set.of("about", "domains", "cases"));
        Map<String, Object> domains = content.containsKey("domains") ? object(content.get("domains")) : Map.of();
        List<?> cases = (List<?>) content.get("cases");
        assertFalse(cases.isEmpty(), () -> file + " has no case.");
        return cases.stream().map(ConformanceTest::object).map(given -> {
            String name = (String) given.get("name");
            return DynamicTest.dynamicTest(name, () ->
                    assertTimeoutPreemptively(LIMIT, () -> check(given, domains), () -> file.getFileName() + ": " + name));
        });
    }

    private static void check(Map<String, Object> given, Map<String, Object> domains) {
        String ask = (String) given.get("ask");
        assertTrue(QUESTIONS.containsKey(ask), () -> "Unknown question '" + ask + "'.");
        Set<String> known = new TreeSet<>(QUESTIONS.get(ask));
        known.addAll(Set.of("name", "ask", "domain", "expect"));
        only(given, known);

        Object asGiven = copy(given);
        Object domainsAsGiven = copy(domains);
        Object expected = given.get("expect");
        try {
            DrefDomain domain;
            try {
                domain = DrefDomain.from(document(given.get("domain"), domains));
            } catch (IllegalArgumentException refused) {
                if (Boolean.TRUE.equals(given.get("mayRefuse"))) return;
                throw refused;
            }
            Object answer = answer(ask, given, domain, domains);
            assertTrue(same(expected(ask, expected), answer),
                    () -> given.get("name") + "\n  expected " + expected + "\n  answered " + answer);
        } finally {
            assertEquals(asGiven, given, "What was given has changed.");
            assertEquals(domainsAsGiven, domains, "A shared domain has changed.");
        }
    }

    private static Object answer(String ask, Map<String, Object> given, DrefDomain domain, Map<String, Object> domains) {
        DomainModel model = given.containsKey("model") ? domain.model((String) given.get("model")) : null;
        assertEquals(given.containsKey("model"), model != null, "The domain does not have the model of the case.");
        Object data = given.get("data");
        return switch (ask) {
            case "validateDomain" -> report(domain.validate());
            case "validateInstance" -> {
                DomainModel checked = Boolean.TRUE.equals(given.get("stored")) ? model.durable() : model;
                yield report(data == null || data instanceof Map
                        ? DrefValidator.validateInstance(mapOrNull(data), checked, domain.formats())
                        : DrefValidator.validateInstance(data, checked, domain.formats()));
            }
            case "validateWrite" -> {
                ModelAuthority writer = given.get("writer") == null ? null : ModelAuthority.fromString((String) given.get("writer"));
                yield report(data == null || data instanceof Map
                        ? DrefValidator.validateWrite(mapOrNull(data), mapOrNull(given.get("previous")), model, domain.formats(),
                                writer, !Boolean.FALSE.equals(given.get("requireUnowned")))
                        : DrefValidator.validateWrite(data, model, writer));
            }
            case "compatibility" -> {
                DrefDomain after = DrefDomain.from(document(given.get("after"), domains));
                List<DrefCompatibility.Change> changes = given.containsKey("judges")
                        ? DrefCompatibility.diff(domain, after, judges(object(given.get("judges"))))
                        : DrefCompatibility.diff(domain, after);
                yield Map.of("compatible", DrefCompatibility.isCompatible(changes),
                        "changes", changes.stream().map(ConformanceTest::change).toList());
            }
            case "mapping" -> {
                MappingDefinition mapping = model.mapping((String) given.get("mapping"));
                assertNotNull(mapping, "The model does not have the mapping of the case.");
                yield Boolean.TRUE.equals(given.get("withoutModel")) ? DrefMapper.map(object(data), mapping).target()
                        : DrefMapper.map(object(data), mapping, null, model, domain.formats()).target();
            }
            case "display" -> DrefDisplay.format(model, object(data));
            case "effectiveSensitivity" -> {
                Map<String, Object> out = new LinkedHashMap<>();
                for (Property p : model.properties()) out.put(p.name(), p.effectiveSensitivity().getValue());
                yield out;
            }
            case "durable" -> model.durable().properties().stream().map(Property::name).toList();
            case "classification" -> {
                Map<String, Object> out = new LinkedHashMap<>();
                for (DomainModel m : domain.models()) out.put(m.name(), m.classify().getValue());
                yield out;
            }
            default -> throw new IllegalStateException(ask);
        };
    }

    // ---- comparing an answer with the expected one ----

    private static Object expected(String ask, Object expected) {
        if (ask.startsWith("validate")) {
            Map<String, Object> report = object(expected);
            only(report, Set.of("errors", "warnings"));
            return Map.of("errors", report.get("errors"), "warnings", report.getOrDefault("warnings", List.of()));
        }
        if (ask.equals("compatibility")) only(object(expected), Set.of("compatible", "changes"));
        return expected;
    }

    /** Errors, warnings and changes have no order; everything else has. */
    private static final Set<String> UNORDERED = Set.of("errors", "warnings", "changes");

    private static boolean same(Object expected, Object answer) {
        if (expected instanceof Number a && answer instanceof Number b) {
            return new BigDecimal(a.toString()).compareTo(new BigDecimal(b.toString())) == 0;
        }
        if (expected instanceof Map<?, ?> a && answer instanceof Map<?, ?> b) {
            Set<Object> keys = new java.util.HashSet<>(a.keySet());
            keys.addAll(b.keySet());
            return keys.stream().allMatch(key -> UNORDERED.contains(key) && a.get(key) instanceof List<?> x && b.get(key) instanceof List<?> y
                    ? sameInAnyOrder(x, y) : same(a.get(key), b.get(key)));
        }
        if (expected instanceof List<?> a && answer instanceof List<?> b) {
            Iterator<?> other = b.iterator();
            return a.size() == b.size() && a.stream().allMatch(item -> same(item, other.next()));
        }
        return Objects.equals(expected, answer);
    }

    private static boolean sameInAnyOrder(List<?> expected, List<?> answer) {
        List<Object> left = new ArrayList<>(answer);
        for (Object item : expected) {
            int found = 0;
            while (found < left.size() && !same(item, left.get(found))) found++;
            if (found == left.size()) return false;
            left.remove(found);
        }
        return left.isEmpty();
    }

    private static Map<String, Object> report(ValidationResult result) {
        return Map.of("errors", findings(result.errors()), "warnings", findings(result.warnings()));
    }

    private static List<Object> findings(List<ValidationError> found) {
        return found.stream().<Object>map(e -> Map.of("field", e.field(), "rule", e.rule())).toList();
    }

    private static Map<String, Object> change(DrefCompatibility.Change change) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("severity", change.severity().name());
        out.put("code", change.code());
        out.put("model", change.model());
        out.put("property", change.property());
        out.put("extension", change.extension());
        return out;
    }

    // ---- the short forms of the cases ----

    private static Map<String, Object> document(Object given, Map<String, Object> domains) {
        if (given instanceof String name) {
            assertTrue(domains.containsKey(name), () -> "The file has no domain '" + name + "'.");
            return object(domains.get(name));
        }
        Map<String, Object> document = object(given);
        return document.containsKey("chain") ? chain(object(document.get("chain"))) : document;
    }

    static Map<String, Object> chain(Map<String, Object> size) {
        only(size, Set.of("length", "times", "width"));
        int length = ((Number) size.get("length")).intValue();
        List<Object> models = new ArrayList<>();
        for (int i = 1; i <= length; i++) {
            String type = i < length ? "@V" + (i + 1) : "Number";
            int count = ((Number) size.get(i < length ? "times" : "width")).intValue();
            List<Object> properties = new ArrayList<>();
            for (int j = 1; j <= count; j++) {
                properties.add(Map.of("name", "p" + j, "type", type, "rules", List.of(Map.of("type", "immutable"))));
            }
            models.add(Map.of("name", "V" + i, "properties", properties));
        }
        return Map.of("name", "Chain", "models", models);
    }

    private static Map<String, DrefCompatibility.ExtensionJudge> judges(Map<String, Object> given) {
        Map<String, DrefCompatibility.ExtensionJudge> out = new LinkedHashMap<>();
        given.forEach((key, how) -> out.put(key, judge(object(how))));
        return out;
    }

    private static DrefCompatibility.ExtensionJudge judge(Map<String, Object> how) {
        only(how, Set.of("same", "answer"));
        if (how.get("same") instanceof String name) {
            return (before, after) -> same(before == null ? null : before.get(name), after == null ? null : after.get(name))
                    ? DrefCompatibility.Severity.NON_BREAKING : DrefCompatibility.Severity.BREAKING;
        }
        // A judge in Java can answer nothing but a severity: a word that is none is no answer.
        DrefCompatibility.Severity answer = Arrays.stream(DrefCompatibility.Severity.values())
                .filter(severity -> severity.name().equals(how.get("answer"))).findFirst().orElse(null);
        return (before, after) -> answer;
    }

    // ---- JSON ----

    private static Object java(JsonNode node, Function<JsonNode, Number> numbers) {
        if (node.isObject()) {
            Map<String, Object> out = new LinkedHashMap<>();
            node.fields().forEachRemaining(field -> out.put(field.getKey(), java(field.getValue(), numbers)));
            return out;
        }
        if (node.isArray()) {
            List<Object> out = new ArrayList<>();
            node.forEach(item -> out.add(java(item, numbers)));
            return out;
        }
        return node.isNumber() ? numbers.apply(node) : node.isBoolean() ? (Object) node.booleanValue() : node.textValue();
    }

    private static Object copy(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<Object, Object> out = new LinkedHashMap<>();
            map.forEach((key, held) -> out.put(key, copy(held)));
            return out;
        }
        return value instanceof List<?> list ? new ArrayList<>(list.stream().map(ConformanceTest::copy).toList()) : value;
    }

    private static void only(Map<String, Object> given, Set<String> known) {
        Set<String> unknown = new TreeSet<>(given.keySet());
        unknown.removeAll(known);
        assertTrue(unknown.isEmpty(), () -> "This test does not know " + unknown + ".");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) {
        return (Map<String, Object>) value;
    }

    private static Map<String, Object> mapOrNull(Object value) {
        return value == null ? null : object(value);
    }
}
