# dref-validator (Java)

Domain model and validation library with one dependency, regl's rule engine
(`dev.regl:regl-java`, itself dependency-free). Define a model with `DomainModel.builder` and
`Property.Builder`, validate instances from maps or annotated POJOs, and map foreign payloads
onto your domain models. Java 17+.

Java reference implementation of the [DRef specification](https://dref.dev). The DRef
specification, domain schema, transformation catalog, and example domain documents live in
[`dref-spec`](../dref-spec). The canonical validation rule catalog lives in
[regl](https://regl.dev).

```xml
<dependency>
    <groupId>dev.dref</groupId>
    <artifactId>dref-validator</artifactId>
    <version>0.2.1</version>
</dependency>
```

```groovy
implementation 'dev.dref:dref-validator:0.2.1'
```

---

## 1. Defining a Model

`DomainModel` carries the model name plus its `authority`, `ttl`, `count`, `scope`, `mapsFrom`,
`properties`, `description`, `display`, and `deprecated` flag. Its architectural classification
is **derived**, not declared (DRef 1.1.0 §2.2), and `model.classify()` returns `ModelType`:

- **`CONFIGURATION`** — declares a bounded `count` range and either has no `key` or caps instances
  at `count.max == 1` (a keyed model with `new Range(0, 50000)` remains a bounded `ENTITY`).
- **`EVENT`** — has at least one property, every property is `immutable`, and at least one
  property has `key(true)`.
- **`VALUE`** — has at least one property, every property is `immutable`, and has no `key`.
- **`ENTITY`** — anything else; must declare at least one `key(true)` property.

```java
import dev.dref.*;
import dev.regl.Range;

DomainModel customer = DomainModel.builder("Customer")
    .authority(ModelAuthority.CLIENT)   // client | internal | external
    .ttl(null)                          // null = lifecycle-manager-determined (persistent by default),
                                        // or a duration like "30d" (s, m, h, d, M = 30d, y = 365d)
    .count(new Range(0, null))          // instance count bounds (null side = unbounded)
    .display("{email}")                 // property name or {property} template (optional)
    .property(Property.builder("id", FieldType.STRING)
        .required(true)
        .key(true)
        .startsWith("c_")
        .immutable()
        .build())
    .property(Property.builder("email", FieldType.STRING)
        .required(true)
        .email()
        .sensitivity(Sensitivity.PERSONAL)
        .build())
    .property(Property.builder("creditScore", FieldType.INTEGER)
        .greaterThan(300)
        .unit("pts")
        .build())
    .property(Property.builder("tags", FieldType.STRING)
        .list(true)
        .unique()
        .maxLength(20)
        .build())
    .build();
```

*(The convenience constructors `new DomainModel(name, authority, ttl, count, properties)` and the
7-argument constructor remain available for compact usage.)*

Every rule in the regl catalog has a builder method on `Property.Builder`: `minLength`, `length`,
`pattern`, `range`, `positiveInteger`, `enumOf`, `allowedValues`, `unique`, `email`, and so on.
DRef 1.1.0 also adds `FieldType.INTEGER` (whole numbers with no fractional part), `DomainModel.Builder`
(`description`, `display`, `deprecated`, `map`), and `Property.Builder` metadata (`searchable`,
`sensitivity`, `unit`, `deprecated`, `referenceModelName`, `relation`). A model is immutable when
it has at least one property and every property is `immutable`; uniqueness is defined by the
composite `key` properties.

### Parsing a full domain document (`DrefDomain.from`)

`DrefDomain.from(Map)` reads a JSON-shaped Domain Document — `defaults`, `scopes`, `models` — in
one call. It expands **domain field types** (`defaults.fields`) into their concrete
builtin-backed form at parse time: a property whose `type` names a declared field type resolves
to that field type's builtin type, effective `list` flag, rules (field type rules first, then the
property's own), and semantic defaults (`searchable`, `sensitivity`, `unit`, overridden by the
property). An unresolvable reference — undeclared field type, unknown base, a cycle, or a name
shadowing a builtin — throws an `IllegalArgumentException`. The resolved definitions are exposed
via `domain.fieldTypes()`. A **model reference** (`#Customer`) resolves to the referenced key's
builtin type and follows that key's rules: its field type's, then its own, then the reference's
own (`immutable` and `$field` rules stay with the key).

`domain.validate()` (and `DrefValidator.validateModel`) reports every rule that cannot run on its
property (`unknownRule`, `ruleType`, `rulePattern`; specification §4.7), and checks that every
`mapsFrom` field mapping targets a property declared on its containing model
(`unknownMappingTarget` on `mapsFrom.<mappingName>`).

```java
import dev.dref.*;
import dev.regl.ValidationResult;
import java.util.Map;

DrefDomain domain = DrefDomain.from(jsonMap);                  // expands defaults.fields references
Map<String, DomainFieldType> fieldTypes = domain.fieldTypes(); // name -> resolved definition
DomainModel user = domain.model("User");
ValidationResult result = domain.validate();                   // domain + every model (+ mapsFrom)
```

## 2. Validating Instances

### From a map

```java
import dev.dref.*;
import dev.regl.ValidationResult;
import java.util.List;
import java.util.Map;

Map<String, Object> data = Map.of(
    "id", "c_99814",
    "email", "ada@example.com",
    "creditScore", 750,
    "tags", List.of("vip", "imported")
);

// Validate the model definition itself, then an instance:
ValidationResult modelCheck = DrefValidator.validateModel(customer);
ValidationResult result = DrefValidator.validateInstance(data, customer);

if (!result.isValid()) {
    result.errors().forEach(e ->
        System.out.println(e.field() + ": [" + e.rule() + "] " + e.message()));
}
```

Each value's runtime type is matched against the property's `FieldType` — a wrong scalar type is
a `type` error regardless of path (map, POJO, or per-list element), e.g. `"12.5"` on a `Number`
property, `80.5` on an `Integer` property, or `42` on a `String` property. Temporal types accept
a `String` or a parsed date/time value (`java.time.*`); the domain-`formats` overload additionally
checks temporal `String` values lexically (a `DateTime` in the ISO form may carry a fraction of a
second, one to nine digits: `2026-09-08T10:00:00.250Z`) and, when the domain declares an
`epoch`/`epochMillis` format for a temporal type, accepts whole `Number` values instead (a
fractional number is a `format` error). Named formats `iso8601`/`epoch`/`epochMillis` are honored
for `date`, `time`, and `dateTime` alike.

### Warning-severity rules

In a JSON domain document, set `"severity": "warn"` on a rule so its failures are reported as
**warnings** and never fail validation. Programmatically on `Property.Builder`, attach a `Rule`
with `.withWarnOnly(true)` via `.addRule(...)` (or set `@Email(warnOnly = true)` on a
`dev.regl.rules` annotation):

```java
import dev.dref.*;
import dev.regl.Rule;
import dev.regl.ValidationResult;
import java.util.List;
import java.util.Map;

DomainModel customerModel = new DomainModel(
    "Customer", ModelAuthority.CLIENT, null, null,
    List.of(
        Property.builder("email", FieldType.STRING)
            .required(true)
            .key(true)
            .addRule(Rule.email().withWarnOnly(true))
            .build()
    )
);

ValidationResult result = DrefValidator.validateInstance(
    Map.of("email", "not-an-email"), customerModel);
result.isValid();        // true
result.errors();         // []
result.warnings();       // [ValidationError[field=email, rule=email, value=null, message=...]]
result.hasWarnings();    // true
```

### Failing loudly: exceptions and callbacks

Besides inspecting the returned `ValidationResult`, failures can be handled as an exception or in
a callback:

```java
// Throw on failure (warnings never throw): DrefValidationException wraps the result.
try {
    DrefValidator.validateInstanceOrThrow(data, customerModel);
} catch (DrefValidationException e) {
    e.result().errors().forEach(err -> System.err.println(err.field() + ": " + err.message()));
}

// Or handle the failed result in a callback (invoked only when validation does not pass):
DrefValidator.validateInstance(
    data, customerModel, failed -> failed.errors().forEach(System.err::println));
```

- Returned `ValidationResult`, `*OrThrow`, and a trailing `Consumer<ValidationResult>` callback
  are all available for `validateInstance` (map, POJO introspection, and one-call annotated POJO)
  and `validateWrite` (map and POJO).
- `validateModel` and `validateProperty` return `ValidationResult` and provide `*OrThrow`
  variants (`validateModelOrThrow`, `validatePropertyOrThrow`), with no callback overload.

### Restricting writers per property (`validateWrite`)

A property may declare which principal is allowed to **set** it via
`Property.Builder.authority(...)` (`client`, `internal`, or `external`).
`validateWrite(data, model, writer)` runs full instance validation and additionally fails every
property present in the payload whose effective authority does not match the writer — its own when
declared, otherwise the model's (which defaults to `internal` when omitted or `null`). Properties
the payload leaves untouched are unrestricted, so the same call guards both creates and updates.
Passing a `null` writer skips the authority check. `validateInstance` remains authority-agnostic.

```java
import dev.dref.*;
import java.util.List;
import java.util.Map;

DomainModel userModel = new DomainModel(
    "User", ModelAuthority.CLIENT, null, null,
    List.of(
        Property.builder("username", FieldType.STRING).required(true).key(true).build(),
        Property.builder("emailVerified", FieldType.BOOLEAN)
            .authority(ModelAuthority.INTERNAL)   // only backend logic may set it
            .build()
    )
);

DrefValidator.validateWrite(Map.of("username", "ada"), userModel, ModelAuthority.CLIENT).isValid(); // true
DrefValidator.validateWrite(Map.of("username", "ada", "emailVerified", true),
    userModel, ModelAuthority.CLIENT).isValid();   // false — emailVerified is internal
```

For full-object updates (`PUT`), pass the `previous` record so `authority` and `immutable` are
checked only on properties added, removed, or changed. Pass `requireUnowned = false` to skip
`required` checks on fields owned by another authority (for example, internal-owned fields filled
in by a backend handler after validating a client request):

```java
DrefValidator.validateWrite(data, previous, userModel, Formats.ISO, ModelAuthority.CLIENT);
DrefValidator.validateWrite(data, previous, userModel, Formats.ISO, ModelAuthority.CLIENT, false);
```

In annotated POJOs, set `@Property(authority = "internal")` (blank inherits the model-level
authority; a bare `@Model` defaults to `internal`). `validateWrite` is also available for POJO
instances, with `OrThrow` and callback overloads mirroring `validateInstance`.

### From a POJO, by introspection

Values are read via getters (`getX()`, `isX()`), record accessors, and public fields, then matched
against the model. Java values are checked against the expected `FieldType`, so a `String` where
a `Number` is expected is reported as a `type` error.

```java
import dev.dref.*;
import java.util.List;

record Customer(int id, String email) {}

DomainModel recordModel = new DomainModel(
    "Customer", ModelAuthority.CLIENT, null, null,
    List.of(
        Property.builder("id", FieldType.INTEGER).required(true).key(true).positiveInteger().build(),
        Property.builder("email", FieldType.STRING).required(true).email().build()
    )
);

DrefValidator.validateInstance(new Customer(42, "ada@example.com"), recordModel).isValid(); // true
DrefValidator.validateInstance(new Customer(42, "nope"), recordModel).isValid();            // false
```

### From an annotated POJO — the model described in the class

```java
import dev.dref.DomainModel;
import dev.dref.DrefModel;
import dev.dref.DrefValidator;
import dev.dref.FieldType;
import dev.dref.ModelAuthority;
import dev.dref.annotation.Model;
import dev.dref.annotation.Property;
import dev.regl.ValidationResult;
import dev.regl.rules.Email;
import dev.regl.rules.GreaterThan;
import dev.regl.rules.StartsWith;

@Model(name = "Customer", authority = ModelAuthority.CLIENT, ttl = "30d")
class Customer {
    @Property(required = true, key = true, description = "Customer identifier")
    @StartsWith("c_")
    private String id;

    @Property(required = true)
    @Email
    private String email;

    @Property(type = FieldType.INTEGER)
    @GreaterThan(300)
    private int creditScore;

    Customer(String id, String email, int creditScore) {
        this.id = id;
        this.email = email;
        this.creditScore = creditScore;
    }

    public String getId() { return id; }
    public String getEmail() { return email; }
    public int getCreditScore() { return creditScore; }
}

// Build the model from the class...
DomainModel customerModel = DrefModel.build(Customer.class);

// ...or derive and validate in one call:
ValidationResult ok = DrefValidator.validateInstance(new Customer("c_1", "ada@example.com", 750));
```

`@Model` and `@Property` live in `dev.dref.annotation`; the rule annotations live in
`dev.regl.rules`, mirroring the `Property.Builder` methods (`@MinLength(2)`, `@Email`,
`@Range(min = 1, max = 10)`, `@Unique`, `@AllowedValues({...})`, `@PositiveInteger`, `@IsTrue`,
and so on). There is no `@Immutable` annotation — immutability is a DRef write-guard declared with
`Property.builder(...).immutable()` or `{ "type": "immutable" }` in a domain document.

A `@Property(name = ...)` renames the model property and is respected by introspection. The
property `type` defaults to inference from the Java type (`String`, numeric primitives/`Number` →
`Number`, `boolean` → `Boolean`, `LocalDate` → `Date`, `LocalTime` → `Time`, `Instant` →
`DateTime`, `List<String>` → `String` + `list`), or can be set explicitly:
`@Property(type = FieldType.INTEGER)`.

> **Naming note:** `dev.dref.annotation.Property` (annotation) shadows the `dev.dref.Property`
> record (used by `Property.builder`) if you import both in one file. When a file uses both the
> annotation and the builder, keep `import dev.dref.Property;` and qualify the annotation
> `@dev.dref.annotation.Property(...)` (or vice-versa).

## 3. Mapping Foreign Payloads

A `MappingDefinition` describes how a foreign payload maps onto a model (embedded in its
`mapsFrom` list). Only the mapping is expressed — validating the incoming object against its own
model document is the caller's responsibility.

```java
import dev.dref.*;
import java.util.List;
import java.util.Map;

MappingDefinition mapping = MappingDefinition.builder("Stripe PaymentIntent")
    .provider("Stripe")
    .field("id")                                        // 1:1 identity copy
    .field("amount", "amountMinor")                     // renamed 1:1
    .field("status", "state",
        List.of(new Transform(TransformType.LOWER_CASE),
                new Transform(TransformType.REPLACE,
                    Map.of("pattern", "succeeded", "replacement", "paid"))))
    .field("created", "createdAt",
        List.of(new Transform(TransformType.FORMAT_DATE, "unix")))
    .build();

Map<String, Object> stripe = Map.of(
    "id", "pi_3O...",
    "amount", 1995,
    "status", "SUCCEEDED",
    "created", 1699899982
);

MappingResult result = DrefMapper.map(stripe, mapping);
if (result.isValid()) {
    Map<String, Object> paymentIntent = result.target();
}
```

- `formatDate` takes the **source** format (`"unix"` for epoch seconds/millis, a dref token
  pattern such as `"YYYY/MM/DD"` to parse strings, or blank for ISO, read with or without a
  fraction of a second). The **output** format is resolved from the target domain: the
  `defaults.formats` entry for the mapped property's field type (`Date`/`Time`/`DateTime`),
  falling back to ISO `YYYY-MM-DDTHH:mm:ssZ`. Named outputs are honored: `iso8601` renders that
  value kind's ISO pattern, while `epoch`/`epochMillis` map to whole-number Unix seconds or
  milliseconds. Pass the target model and domain formats to drive it:

```java
Formats commerceFormats = new Formats("YYYY-MM-DD", "HH:mm:ss", "YYYY-MM-DDTHH:mm:ssZ");
DrefMapper.map(stripe, mapping, null, paymentIntentModel, commerceFormats);
```

- Custom transforms resolve through a `customResolver`: `Function<String, Function<Object, Object>>`
  keyed by the free-text parameter.

```java
import java.util.function.Function;

Function<String, Function<Object, Object>> resolver = name -> value ->
    name.equals("com.acme.slug") ? String.valueOf(value).toLowerCase().replace(' ', '-') : value;

MappingResult result = DrefMapper.map(source, mapping, resolver);
```

## 4. DRef 1.1.0 Helpers

- **Display labels (`DrefDisplay`)** — format a model's `display` property name or `{property}`
  template against an instance map, and validate or inspect template references:
  ```java
  String label = DrefDisplay.format("{firstName} {lastName}", Map.of("firstName", "Ada", "lastName", "Lovelace"));
  // "Ada Lovelace"
  ```
- **Relations (`PropertyRelation`)** — attach optional `as`, `description`, `inverse`, and
  `inverseDescription` metadata to a `#Model` reference property. When `as` is omitted,
  `PropertyRelation.defaultAs("customerId")` returns `"customer"` (`"tagIds"` → `"tags"`), or
  `null` when no key suffix matches.
- **Retention durations (`DrefDuration`)** — validate and parse `ttl` strings into seconds
  (`s`, `m`, `h`, `d`, `M = 30d`, `y = 365d`):
  ```java
  boolean ok = DrefDuration.isValid("3M");          // true
  long seconds = DrefDuration.parseSeconds("3M");   // 7_776_000L
  ```
- **Semantic defaults (`Property`)** — `effectiveSensitivity()` returns the property's
  `Sensitivity` (`PUBLIC`, `INTERNAL`, `PERSONAL`, `SECRET`, defaulting to `INTERNAL`).
  `effectiveSearchable()` returns `false` for `SECRET` properties, otherwise the explicit
  `searchable` flag, defaulting to `true` only for non-reference `FieldType.STRING` properties.
- **Compatibility diffing (`DrefCompatibility`)** — compare two `DrefDomain` versions and classify
  each change as `BREAKING` or `NON_BREAKING`:
  ```java
  List<DrefCompatibility.Change> changes = DrefCompatibility.diff(before, after);
  boolean compatible = DrefCompatibility.isCompatible(changes);
  ```

---

See [SPECIFICATION.md](../dref-spec/SPECIFICATION.md) and the
[dref-spec README](../dref-spec/README.md) for the domain specification and transformation catalog,
and [regl.dev](https://regl.dev) for the canonical validation rule catalog.

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
