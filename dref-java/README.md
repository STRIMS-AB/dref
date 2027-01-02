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
    <version>0.3.1</version>
</dependency>
```

```groovy
implementation 'dev.dref:dref-validator:0.3.1'
```

---

## 1. Defining a Model

`DomainModel` carries the model name plus its `authority`, `ttl`, `count`, `scope`, `mapsFrom`,
`properties`, `description`, `display`, `extensions`, and its `deprecated` and `ephemeral` flags.
Its architectural classification is **derived**, not declared (specification §2.2), and
`model.classify()` returns `ModelType`:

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

`DrefDomain.from(Map)` reads a JSON-shaped Domain Document — `defaults`, `scopes`, `models`,
`extensions` — in one call. It expands **domain field types** (`defaults.fields`) into their concrete
builtin-backed form at parse time: a property whose `type` names a declared field type resolves
to that field type's builtin type, effective `list` flag, rules (field type rules first, then the
property's own), and semantic defaults (`searchable`, `sensitivity`, `unit`, overridden by the
property). The resolved definitions are exposed via `domain.fieldTypes()`. A **model reference**
(`#Customer`) resolves to the referenced key's builtin type and follows that key's rules: its field
type's, then its own, then the reference's own (`immutable` and `$field` rules stay with the key).

A document that cannot be read throws an `IllegalArgumentException` that says where it is wrong: a
text where a list belongs (`models[0].properties[1].rules must be a list, but got 'email'.`), an
undeclared field type, an unknown base, a cycle, a name shadowing a builtin, or a rule with a wrong
parameter. Names are read exactly as the specification writes them: `String` is a type, `string`
is not.

An attribute that DRef does not have, such as a misspelled one, is ignored, and `domain.validate()` says so
in its warnings: `unknownAttribute` on `models[0].properties[1].requierd`. The domain stays valid; the JSON
Schema (`https://dref.dev/schemas/v1/domain.json`) refuses the document. When `from` refuses a document, its
message names these attributes too, because one may be the reason (`tpye` in place of `type`).

`domain.validate()` (and `DrefValidator.validateModel`) reports every rule that cannot run on its
property (`unknownRule`, `ruleType`, `rulePattern`, `param`; specification §4.7), and checks that
every `mapsFrom` field mapping targets a property declared on its containing model
(`unknownMappingTarget` on `mapsFrom.<mappingName>`). `domain.validate()` also checks what the
models say of one another: references, relations and embedded values. The specification lists every
error in §5.6.

```java
import dev.dref.*;
import dev.regl.ValidationResult;
import java.util.Map;

DrefDomain domain = DrefDomain.from(jsonMap);                  // expands defaults.fields references
Map<String, DomainFieldType> fieldTypes = domain.fieldTypes(); // name -> resolved definition
DomainModel user = domain.model("User");
ValidationResult result = domain.validate();                   // domain + every model (+ mapsFrom)
```

### Embedded values

A property can hold the data of another model itself, such as an address or an amount of money. In a
domain document its type is `@Address`; with the builders it is `Property.embedded(...)`. The model
it holds must be a value: no `key`, and every property `immutable`.

```java
import dev.dref.*;
import dev.regl.ValidationResult;
import java.util.Map;

DrefDomain shop = DrefDomain.builder("Shop")
    .model(DomainModel.builder("Address")
        .property(Property.builder("street", FieldType.STRING)
            .required(true).immutable().sensitivity(Sensitivity.PERSONAL).build())
        .property(Property.builder("city", FieldType.STRING)
            .required(true).immutable().build())
        .build())
    .model(DomainModel.builder("Buyer")
        .display("{id}, {address.city}")
        .property(Property.builder("id", FieldType.STRING).required(true).key(true).build())
        .property(Property.embedded("address", "Address").build())
        .property(Property.embedded("deliveries", "Address").list(true).range(0, 5).build())
        .build())
    .build();

shop.validate().isValid();   // true

DomainModel buyer = shop.model("Buyer");
ValidationResult result = DrefValidator.validateInstance(
    Map.of("id", "b_1", "address", Map.of("street", "Storgatan 1")), buyer);
result.errors();             // [ValidationError[field=address.city, rule=required, ...]]
```

- **Take the model from its domain**, as with `shop.model("Buyer")` above. It finds `Address` in the
  domain each time a record is checked, so after `removeModel` and `addModel` the new definition
  counts. A model that is in no domain knows only the name of the value it holds, and a record with
  such a value is refused (`unknownEmbeddedValue`). To use a model without a domain, give it the
  value's model instead of the name: `Property.embedded("address", address)`.
- **Who may write it, and whether it is stored,** is said by the property that holds the value, with
  `authority` and `ephemeral`. The value's own model declares neither. A property that holds a value
  cannot be a `key`.
- **Sensitivity** goes up to the property that holds the value: `effectiveSensitivity()` of
  `address` is `PERSONAL`, because `street` is.
- `domain.validate()` refuses a value that leads back to itself (`embeddedValueCycle`) and a model
  with more than 1,000 properties when its values are opened out (`embeddedValueTooLarge`).

### What is never stored

`ephemeral(true)` marks what lives in memory or on the wire only: a property, or a whole model. A
property follows its model unless it says otherwise. A live record is checked against the model, and
a stored one against `model.durable()`, the same model without its ephemeral properties:

```java
import dev.dref.*;
import java.util.Map;

DomainModel run = DomainModel.builder("Run")
    .property(Property.builder("id", FieldType.STRING).required(true).key(true).build())
    .property(Property.builder("distance", FieldType.NUMBER).unit("m").build())
    .property(Property.builder("speed", FieldType.NUMBER).required(true).ephemeral(true).build())
    .build();

Map<String, Object> live = Map.of("id", "run_7", "distance", 1240, "speed", 3.5);
Map<String, Object> stored = Map.of("id", "run_7", "distance", 1240);

DrefValidator.validateInstance(live, run).isValid();               // true
DrefValidator.validateInstance(stored, run).isValid();             // false — speed is required
DrefValidator.validateInstance(stored, run.durable()).isValid();   // true
```

A `key` cannot be ephemeral, unless its whole model is (`ephemeralKey`).

### Extensions

A domain, a model and a property each take `extensions`, where your own tools keep what they need to
know. A key is `<owner>.<name>` in lowercase, and its value is an object. DRef keeps them as they
are, and no check of a record looks at them.

```java
import dev.dref.FieldType;
import dev.dref.Property;
import java.util.Map;

Property placedAt = Property.builder("placedAt", FieldType.DATETIME)
    .extension("acme.storage", Map.of("column", "placed_at"))
    .build();

placedAt.extensions().get("acme.storage");   // {column=placed_at}
```

`domain.validate()` reports any other key or value as `extensionFormat`, and also a key that starts
with `dref.`: those are reserved for the specification.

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

The `field` of an error says where it is: `email`, `tags[2]`, `address.city`. Its `rule` is the type
of the rule that refuses the value (`email`, `maxLength`), or one of `required`, `type`, `format`
and `unknownEmbeddedValue`.

A property is unset when it is absent, `null` or the empty text `""` (on a list or an embedded value,
`""` is a wrong type). An unset property that is `required` is one `required` error. On any other,
only the rule `notNull` is checked, which refuses an absent property and `null`.

Each value's runtime type is matched against the property's `FieldType` — a wrong scalar type is
a `type` error regardless of path (map, POJO, or per-list element), e.g. `"12.5"` on a `Number`
property, `80.5` on an `Integer` property, or `42` on a `String` property. Temporal types accept
a `String` or the parsed value (`java.time.*`), which counts as its text in the domain's format; the
domain-`formats` overload additionally checks temporal `String` values lexically (a `DateTime` in the
ISO form may carry a fraction of a second, one to nine digits: `2026-09-08T10:00:00.250Z`) and, when
the domain declares an `epoch`/`epochMillis` format for a temporal type, accepts whole `Number`
values instead (a fractional number is a `format` error). Named formats
`iso8601`/`epoch`/`epochMillis` are honored for `date`, `time`, and `dateTime` alike.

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
checked only on properties added, removed, or changed. Numbers are compared by their value (`1` and
`1.0` are equal), lists in order, and objects whatever the order of their keys. An embedded value is
written whole: when anything in it changes, the property that holds it has changed. Pass
`requireUnowned = false` to skip `required` and `notNull` on fields owned by another authority (for
example, internal-owned fields filled in by a backend handler after validating a client request):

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
a `Number` is expected is reported as a `type` error. An enum constant counts as its name. An object
that a property holds as an embedded value is read in the same way, alone or in a list.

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
`Property.builder(...).immutable()` or `{ "type": "immutable" }` in a domain document. A class
without a `key` is a value, so all its properties are immutable.

A `@Property(name = ...)` renames the model property and is respected by introspection. The
property `type` defaults to inference from the Java type (`String`, numeric primitives/`Number` →
`Number`, `boolean` → `Boolean`, `LocalDate` → `Date`, `LocalTime` → `Time`, `Instant` →
`DateTime`, `List<String>` → `String` + `list`), or can be set explicitly:
`@Property(type = FieldType.INTEGER)`.

A member whose own class is annotated with `@Model` holds an embedded value, and so does a list or an
array of such a class:

```java
import dev.dref.DrefValidator;
import dev.dref.annotation.Model;
import dev.dref.annotation.Property;
import dev.regl.ValidationResult;
import java.util.List;

@Model
record Address(
    @Property(required = true) String street,
    @Property(required = true) String city) {}

@Model
record Buyer(
    @Property(required = true, key = true) String id,
    @Property Address address,
    @Property List<Address> deliveries) {}

Buyer buyer = new Buyer("b_1", new Address("Storgatan 1", null), List.of());
ValidationResult result = DrefValidator.validateInstance(buyer);
result.errors();   // [ValidationError[field=address.city, rule=required, ...]]
```

`DrefModel.build(Buyer.class)` finds the model of `Address` by itself. A `DrefDomain` takes both
models, like any others.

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

- A target may be a property inside an embedded value, such as `.field("ship_city", "address.city")`.
  This needs the target model, which says that `address` holds a value. A field that comes out `null`
  is then left out, so a payload without an address does not make an empty one.

- Custom transforms resolve through a `customResolver`: `Function<String, Function<Object, Object>>`
  keyed by the free-text parameter.

```java
import java.util.function.Function;

Function<String, Function<Object, Object>> resolver = name -> value ->
    name.equals("com.acme.slug") ? String.valueOf(value).toLowerCase().replace(' ', '-') : value;

MappingResult result = DrefMapper.map(source, mapping, resolver);
```

## 4. Helpers

- **Display labels (`DrefDisplay`)** — format a model's `display` property name or `{property}`
  template against an instance map, and validate or inspect template references:
  ```java
  String label = DrefDisplay.format("{firstName} {lastName}", Map.of("firstName", "Ada", "lastName", "Lovelace"));
  // "Ada Lovelace"
  ```
  A name may lead into an embedded value: `{address.city}`. Numbers are written in plain digits (`20`,
  not `20.0`), and the elements of a list with `, ` between them. The label is `null` when nothing in
  it has a value.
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
  `Sensitivity` (`PUBLIC`, `INTERNAL`, `PERSONAL`, `SECRET`, defaulting to `INTERNAL`), and for an
  embedded value the highest of its own and of everything inside it. `effectiveSearchable()` returns
  `false` for `SECRET` properties, otherwise the explicit `searchable` flag, defaulting to `true` only
  for `FieldType.STRING` properties that are neither a reference nor an embedded value.
- **Compatibility diffing (`DrefCompatibility`)** — compare two `DrefDomain` versions and classify
  each change as `BREAKING` or `NON_BREAKING`:
  ```java
  List<DrefCompatibility.Change> changes = DrefCompatibility.diff(before, after);
  boolean compatible = DrefCompatibility.isCompatible(changes);
  ```
  A change in an extension is `UNKNOWN`, since only its owner knows what it means, and
  `isCompatible` is `false` then. Give a judge for each key you know:
  ```java
  DrefCompatibility.ExtensionJudge storage = (was, is) ->
      was == null ? DrefCompatibility.Severity.NON_BREAKING : DrefCompatibility.Severity.BREAKING;
  DrefCompatibility.diff(before, after, Map.of("acme.storage", storage));
  ```

## 5. Coming from 0.2

The methods of 0.2 are all there. These answers are different:

- **Errors have the name of the rule.** `RULE_FAILED` is now the rule's type, such as `email`, or
  `required`. `TYPE_MISMATCH` and `NOT_A_LIST` are now `type`. The second element of a list is at
  `tags[1]`, where it was at `tags.1`.
- **The empty text is unset.** `""` is refused on a `required` property, and on any other its rules
  are not checked.
- **Names are exact.** The type `string` and the format `ISO8601` were read as `String` and
  `iso8601`. Now the type is refused, and the format is a pattern like any other.
- **A document with something wrong in it is not read**: a `maxLength` of `2.5`, an empty `enum`, a
  `replace` without a `pattern`, a `substring` from `-1`, a text
  where a list, a number or `true` belongs, a `version` that is a number. Such parts were dropped or
  turned into something else. The words of `authority`, `sensitivity` and `severity` are read exactly
  too: `Client` is refused.
- **A rule that does not fit its property**, such as `positive` on a `String`, is an error on each record that
  has the property. The check threw an exception. `validate()` reports it on the model as `ruleType`, as before.
- **`notNull` refuses an absent property**, not only `null`. A client that sends part of a record now
  gets this error for what it leaves out.
- **Days and times that do not exist** are refused: `2026-02-30` in a `Date` or a `DateTime`, and `24:00:00` in
  a `Time`. They were let through.
- **Lists**: `null` in a list is a `type` error, and `unique` refuses `[1, 1.0]`, since numbers are
  equal by their value.
- **The transform `replace`** writes its `replacement` as it stands. A `$1` or a `\` in it had a meaning of its
  own, and could make the mapping throw.
- **A rule whose parameter comes from the record** (`$field`) is left out when that value cannot be its
  parameter, such as a text that is not a regular expression. The check threw an exception.
- **Annotated classes**: a class without a `key` is a value, so every property of it is `immutable`,
  and a write that changes one is refused. A record that changes, such as the settings of an account,
  needs a `key`. A member whose class is annotated with `@Model` is an embedded value. It was a `String`.
- **The rules of a property with a dot in its name** are checked. They were not.
- **Labels** write `20.0` as `20` and a list without brackets, and leave out an object.
- **`validate()`** says `unknownModelReference` where it said `unknownRelationTarget`, and tells the
  second scope of a name at `scopes[<name>]`.
- **`DrefCompatibility.Severity`** has a third constant, `UNKNOWN`, for a change in an extension.

---

See [SPECIFICATION.md](../dref-spec/SPECIFICATION.md) and the
[dref-spec README](../dref-spec/README.md) for the domain specification and transformation catalog,
and [regl.dev](https://regl.dev) for the canonical validation rule catalog.

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
