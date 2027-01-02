# DRef Specification — Open Domain Model, Validation & Mapping Contract

**Version:** 1.2.0  
**Authority:** [dref.dev](https://dref.dev)  
**Standard URI:** `https://dref.dev/specification.json`

---

## 1. Overview

**DRef** (Domain Reference) is an open specification for declaring domains, organizing their models (with
optional scope membership), and attaching structural governance rules and field-level validation rules.

A DRef **Domain Document** serves as:
1. The **contract definition** across APIs, distributed services, databases, and client runtimes.
2. The **declarative rulebook** for input validation, schema enforcement, and edge boundary checks.
3. The **single source of truth** for data models, defining ownership, mutability, lifecycle retention (TTL), and structural bounds.
4. The home of **incoming mapping definitions** (`mapsFrom`) that describe how foreign payloads are imported onto a model.

---

## 2. Model Definition & Metadata (`MODEL`)

A **Model** represents a discrete domain concept (e.g. `Customer`, `PaymentIntent`, `AuditLog`, `SystemConfig`).
Models are declared at the top level of a Domain Document (never nested); they may optionally reference a
**Scope** by name through the `scope` attribute (see §5). Each model defines its authority, lifecycle,
structural rules, and — for externally-fed models — the mapping definitions used to import foreign
payloads. Its **architectural classification** (entity / event / value / configuration) is *derived* from that
structure, never declared (see §2.2).

The `scope` attribute, when present, references a scope declared in the document's sibling `scopes` array;
it is a lightweight membership marker, not an ownership container. A model is addressed as
`<domain>/<scope>/<model>` when needed outside the document; an unscoped model is addressed as `<domain>/<model>`.

```json
{
  "name": "PaymentIntent",
  "scope": "orders",
  "authority": "external",
  "mapsFrom": [
    {
      "name": "Stripe PaymentIntent",
      "provider": "Stripe",
      "version": "1.0.0",
      "fields": [
        "id",
        "status",
        { "from": "order_id", "to": "orderId" },
        { "from": "amount", "transform": [{ "type": "divide", "param": 100 }] }
      ]
    }
  ],
  "properties": [
    { "name": "id", "type": "String", "required": true, "key": true },
    { "name": "status", "type": "String", "required": true },
    { "name": "orderId", "type": "String", "required": true },
    { "name": "amount", "type": "Number", "required": true }
  ]
}
```

### 2.1 Model Attributes Specification

| Attribute | Type | Values / Format | Description |
| :--- | :--- | :--- | :--- |
| **`name`** | `string` | PascalCase `^[A-Z][a-zA-Z0-9_]*$` | Unique model identifier within the domain namespace. |
| **`authority`** | `enum` | `client`, `internal`, `external` | Originating source of truth / authority for instance creation (defaults to `internal` when omitted). |
| **`ttl`** | `string` | `<integer><unit>` — `s`, `m`, `h`, `d`, `M`, `y` | Retention duration expression. An omitted `ttl` is lifecycle-manager-determined (persistent by default) and is not modelled in DRef. |
| **`count`** | `range` | `{ min?, max? }` | Inclusive instance-count range. Either bound optional; absent means unbounded instance count. `min` defaults to `0` when omitted. |
| **`description`** | `string` | Free text | Optional: what the model is, for the people who read the domain. |
| **`display`** | `string` | Property name or `{prop}` template | Optional: the label of an instance (e.g. `name` or `{firstName} {lastName}`, see §2.6). |
| **`deprecated`** | `boolean` | `true` / `false` | Optional: marks a model superseded during non-breaking evolution. |
| **`ephemeral`** | `boolean` | `true` / `false` | Optional (1.2.0): `true` when instances live in memory or on the wire only and are never stored. Properties follow their model unless they say otherwise (defaults to `false`, see §3.3). |
| **`scope`** | `string` | Lowercase kebab-case `^[a-z0-9_-]+$` | Optional reference to a Scope declared in the document's `scopes` array. Referencing an undeclared scope is invalid. |
| **`mapsFrom`** | `array` | Mapping Definition[] | Incoming mapping definitions describing how foreign payloads are imported onto this model (see §6). |
| **`properties`** | `array` | Property[] | The model's properties with their types and rules. |
| **`extensions`** | `object` | Blocks by `<owner>.<name>` | Optional (1.2.0): what a host keeps in the document for its own use (see §5.5). |

### 2.2 Model Classification (derived)

A model's architectural classification is **derived, not declared** — the document carries **no `type`
attribute**. Validators and tooling classify a model from its structure alone:

- **`configuration`** — the model declares a `count` range (a `min`, a `max` or both) **and** either declares no `key` or caps instances at `max: 1` (e.g. `GatewaySettings`, `RateLimitRule`). A keyed model with `count: { max: 50000 }` remains a bounded `entity`.
- **`event`** — *every* property (at least one) declares the `immutable` rule **and** the model declares a `key` (append-only record such as `PaymentProcessed`, `UserLoggedIn`).
- **`value`** — *every* property (at least one) declares the `immutable` rule with no `key`, so the object is identified entirely by its attributes (e.g. `Money`, `Address`, `GeoCoordinates`).
- **`entity`** — anything else: a model with at least one mutable property (or no properties) and its own identity and lifecycle (e.g. `Customer`, `Order`, `Account`).

Mutability follows the same derivation: a model instance is immutable when *every* property declares the
`immutable` rule; an entity's uniqueness is defined by its composite `key` properties. Neither is a
first-class model attribute.

The classification is machine-checked where it applies: a model that is neither a configuration, an
event, nor a value is treated as an **entity**, which **must declare at least one `key: true` property**
(an `event` has a `key: true` property by definition). The rule is
mirrored by `validateModel` in the TypeScript and Java reference implementations.

### 2.3 Model Authority (`authority`)

Authority appears at two levels with different jobs:

- **Model-level** (this table's `authority`): who owns the record — the originating source of truth for instance creation. By itself it is information for whoever reads the domain; DRef checks it only through the properties that inherit it. It **defaults to `internal` when omitted**.
  - **`client`**: Created or supplied directly by external users or frontend client applications.
  - **`internal`**: Generated and managed strictly by internal backend microservices or core business logic.
  - **`external`**: Ingested or synced from third-party external platforms (e.g. Stripe, ERP, CRM).
- **Property-level** (`authority` on each property): which principal is permitted to **set** that field's value. Omitted properties **inherit the model-level authority** (which itself defaults to `internal` when the model omits it). `validateWrite` enforces it (see §5.3): a write fails on every property present in the payload whose *effective* authority (its own, or inherited) does not match the writer, e.g. a `client` writer attempting to set an `internal` field. `validateInstance` remains authority-agnostic. An embedded value is written whole, under the authority of the property that holds it (see §3.1.1).

### 2.4 Model Retention (`ttl`)
- `ttl` is an **expression** of an integer and a unit — `s` (seconds), `m` (minutes), `h` (hours),
  `d` (days), `M` (months = 30 days = `2_592_000` s), `y` (years = 365 days = `31_536_000` s): e.g. `"5s"`, `"2m"`, `"24h"`, `"30d"`, `"1M"`. It is not an
  enum of fixed values.
- A model with **no** `ttl` (null) is governed by the lifecycle manager — which is currently outside
  DRef's scope — and may be treated as persistent by default. DRef only models explicit retention
  durations; the value `persistent` is not part of the language.

### 2.5 Model Instance Count (`count`)

`count` bounds the total number of instances permitted for a model. It is an inclusive range
`{ min, max }` where either bound may be omitted:

- **`min` defaults to `0`** when omitted, so `{ "max": 1000000 }` and `{ "min": 0, "max": 1000000 }`
  are equivalent.
- An **absent `count`** means the instance count is **unbounded** (same as `{ "min": 0 }`).
- The default `{ "min": 0, "max": Infinity }` is therefore never written explicitly — catalog
  documents omit `count` entirely except when a bound is actually constraining.

```json
{ "name": "GatewaySettings", "count": { "max": 1 } }
```

### 2.6 Instance Label (`display`)

`display` says how to name an instance to a person. It is a text with property names in braces, such as
`{firstName} {lastName}`; a property name alone, such as `name`, is short for `{name}`. Blanks inside the braces
make no difference. The name may be a path into an embedded value: `{address.city}` (§3.1.1).

- **Values** — a number is written in plain digits, without an exponent, and without a fraction when it is
  whole (`20`, `19.99`). A boolean is `true` or `false`. The elements of a list are separated by `, `.
- **Blanks** (spaces, no-break spaces, tabs and line breaks) around a value and around the label are removed, and
  several in a row become one.
- **Nothing to show** — an unset property gives nothing, and so do a text of blanks, an empty list and an object.
  In a list, an element that gives nothing is left out. When none of the named properties gives anything, there is
  no label (`null`). A blank `display` is as none.
- **Errors of the document** — braces that are not balanced or that hold no name (`pattern`), a name that leads
  to no property (`unknownDisplayProperty`), and the name of an embedded value itself, or of a list of them
  (`embeddedValueDisplay`): a value is not a text, so name a property inside it.

The label is written by `formatDisplay(model, instance)` in TypeScript and
`DrefDisplay.format(model, instance)` in Java.

---

## 3. Field Types & Primitive Catalog

Every property on a model has an explicit data type. A property's `type` is either a **builtin**
(`"String"`, `"Number"`, `"Integer"`, `"Boolean"`, `"Date"`, `"DateTime"`, `"Time"`) or a **domain field type** declared
under `defaults.fields` (see §5.1.1), which expands to one of the builtins:

| Field Type | Syntax | Description | Example |
| :--- | :--- | :--- | :--- |
| **String** | `"String"` | UTF-8 character string | `"user@example.com"`, `"acme_inc"` |
| **Number** | `"Number"` | 64-bit IEEE floating-point | `42`, `19.99`, `-3.5` |
| **Integer** | `"Integer"` | A whole number — a `Number` with no fractional part. Not a class: `1.0` and `1e3` qualify, `80.5` does not. | `42`, `1.0`, `2147483648` |
| **Boolean** | `"Boolean"` | Binary flag | `true`, `false` |
| **DateTime** | `"DateTime"` | ISO-8601 UTC timestamp | `"2026-09-08T10:00:00Z"` |
| **Date** | `"Date"` | Calendar date (`YYYY-MM-DD`) | `"2026-09-08"` |
| **Time** | `"Time"` | Wall-clock time (`HH:mm:ss`) | `"14:30:00"` |

A property becomes a **list** of any of these with the `"list": true` property attribute (see §4.7 for
how rules apply to lists and their elements, and `specification.json` for all property attributes); collection
elements share the property's field type. Beyond the builtin and domain field types, a property's `type`
may be a **model reference** (`#Model`, §3.1) or an **embedded value model** (`@ValueModel`, §3.1.1).

Accepted **runtime values** for `Date`/`Time`/`DateTime` properties are governed by the domain's
`defaults.formats` (§5.1): either a `String` in the declared format, or — when the domain declares the named
`epoch`/`epochMillis` form — a whole number of Unix seconds/milliseconds.

### 3.1 Model References (`#Model`)

A property whose `type` is `#ModelName` is a **model reference** — a cross-model link (foreign key)
to the named model, which must be declared in the same domain document. This is the DRef-native way
to express the relationships that turn a set of models into a connected graph; the `#`-prefixed
namespace is reserved exclusively for model references and may not be used for domain field types
(§5.1.1).

```json
{
  "models": [
    { "name": "Category", "properties": [
      { "name": "id", "type": "String", "key": true },
      { "name": "name", "type": "String" }
    ]},
    { "name": "Product", "properties": [
      { "name": "id", "type": "String", "key": true },
      { "name": "categoryId", "type": "#Category", "required": true }
    ]}
  ]
}
```

Semantics:

- **Target** — the reference resolves to the referenced model's **key property** (§2); the model must
  declare exactly one key property for the link to be unambiguous. This is checked for a reference whose
  `relation` has a name, `as` or `inverse` (`relationTargetKey`). Any other reference follows the first of several
  keys, and in a model without a key the first property.
- **Value** — a model-reference property holds the *referenced key's value* at runtime (a scalar:
  `String`, `Number`, or `Integer`), so it is checked as that key is: against the key's builtin type and the key's
  rules. `validateModel` / `validateDomain` never require the foreign instance to be present.
- **Rules** — the reference follows the rules of the referenced key, in this order: the rules of the
  key's field type (§5.1.1, its base's first), then the key's own rules, then the reference's own
  rules. A key that is itself a reference follows its referenced key the same way, to the end of the
  chain; a chain that loops back on itself, or that ends at an embedded value, gives a `String` with none of the
  keys' rules. Two kinds of rule stay with the key, because they say nothing about a value held by another model: `immutable`
  (§2.2) and a rule whose parameter names a sibling (`$field`, §4.3).

  ```json
  { "defaults": { "fields": { "customerId": { "type": "String",
      "rules": [ { "type": "pattern", "param": "^cus_[a-z0-9]{4,24}$" } ] } } },
    "models": [
      { "name": "Customer", "properties": [
        { "name": "id", "type": "customerId", "key": true, "rules": [ { "type": "immutable" } ] } ] },
      { "name": "AmlScreening", "properties": [
        { "name": "id", "type": "String", "key": true },
        { "name": "customerId", "type": "#Customer", "required": true } ] } ] }
  ```

  `AmlScreening.customerId` is a `String` that must match `^cus_[a-z0-9]{4,24}$`: `"4471"` is refused,
  `"cus_4471"` accepted. It is not immutable.
- **Cardinality** — a to-one link (`list` omitted/false) is a plain foreign key; `"list": true` makes it
  a to-many link (a collection of referenced keys).
- **Validation** — `validateDomain` reports `unknownModelReference` when the referenced model is not
  declared, and `modelReference` when the name is not a valid model identifier. References may point
  forward, backward, or to the containing model itself. `resolveModels` (TypeScript) and
  `DrefDomain.from` (Java) resolve a reference to the referenced key's scalar type and rules, so
  instance validation and mapping operate on the expanded property. A rule that cannot run on the
  expanded property is reported like any other (§4.7).

Since DRef 1.1.0, a `#Model` property may also declare an optional **`relation`** object, which names the link in
both directions and says what it means (forbidden on non-`#Model` properties):

```json
{
  "name": "customerId",
  "type": "#Customer",
  "required": true,
  "relation": {
    "as": "customer",
    "description": "Buyer who placed the order",
    "inverse": "orders",
    "inverseDescription": "Orders placed by this customer"
  }
}
```

- `as` names the forward navigation field on the owning model; `inverse` names the reverse navigation
  field on the referenced model. Both must match `^[A-Za-z][A-Za-z0-9_]{0,63}$`, may not be `none`, and may not
  collide with any property or other relation name on their respective models. Upper and lower case make no
  difference here: `Orders` collides with `orders`.
- When `as` is omitted, tooling can derive a default forward navigation name with `defaultRelationAs`
  (TypeScript) or `PropertyRelation.defaultAs` (Java), which strips a common trailing key suffix
  (`customerId` → `customer`, `tagIds` → `tags`, `tag_ids` → `tags`) and returns `null` when no suffix
  matches or the candidate is not a valid distinct name.
- Cardinality is derived from `list`: `one` when `false`/omitted, `many` when `true`. The inverse is
  `many` (or `one` when the referencing property is `key: true` or carries a `unique` rule).

#### 3.1.1 Embedded Value Models (`@ValueModel`) (1.2.0)

A property whose `type` is `@ModelName` holds a **value** of that model: an object or, with `"list": true`, a
list of objects. A `#Model` property (§3.1) holds only the key of a record that lives elsewhere; a
`@ValueModel` property holds the data itself, for example an `@Address`, an amount of `@Money` or a position
as `@Vec3`. The `@` prefix is reserved for embedded value models.

```json
{
  "models": [
    {
      "name": "Address",
      "properties": [
        { "name": "street", "type": "String", "required": true, "sensitivity": "personal", "rules": [{ "type": "immutable" }] },
        { "name": "city", "type": "String", "required": true, "rules": [{ "type": "immutable" }] }
      ]
    },
    {
      "name": "Customer",
      "authority": "client",
      "properties": [
        { "name": "id", "type": "String", "required": true, "key": true },
        { "name": "address", "type": "@Address" },
        { "name": "deliveries", "type": "@Address", "list": true, "rules": [{ "type": "range", "param": { "max": 5 } }] }
      ]
    }
  ]
}
```

A customer then looks like this:

```json
{ "id": "cus_1", "address": { "street": "Storgatan 1", "city": "Uppsala" } }
```

What concerns the **record** is said by the property that holds the value, never inside the value: who may write
it, whether it is stored, whether it is a key. What concerns the **data itself** is said inside the value model:
its types, its rules, its sensitivity.

- **Only values** — the model must be declared in the same domain (`unknownEmbeddedValue`) and classify as a
  `value` (§2.2): at least one property, every property `immutable`, no `key`. An entity, an event or a
  configuration is an `embeddedValueNotValue` error on the property that names it, and keeps the `authority` and
  `ephemeral` it declares for its own records.
- **No key or relation** — the property that holds a value cannot be `key: true` (`embeddedValueKey`), nor declare
  a `relation` (`invalidRelation`).
- **Authority** — a value is written whole, with the property that holds it, under that property's effective
  authority (§2.3). A value model that is held by a property therefore declares no `authority`, neither on itself
  nor on its properties (`embeddedValueAuthority`).
- **Ephemeral** — a value is stored whole, with the property that holds it, or not at all (§3.3). A value model
  that is held by a property therefore declares no `ephemeral` either (`embeddedValueEphemeral`), not even
  `false`.
- **Rules** — the property that holds a value takes `immutable` and `notNull` and, when it is a list, `range` and
  `unique`. Any other rule is a `ruleType` error (§4.7): it belongs on a property of the value model.
- **No loops** — a value model may hold other value models, but none may lead back to itself (`A -> @A`, or
  `A -> @B -> @A`). Each property whose value model leads back to the model that declares the property is an
  `embeddedValueCycle` error.
- **Size** — opened out, with every value replaced by its properties, a model that holds values has at most
  1,000 properties. Each model over the limit is an `embeddedValueTooLarge` error.
- **Paths** — `address.city` names the property `city` inside the value that `address` holds. A `display` (§2.6)
  and the target of a mapping (§6.2) may use such a path, to any depth. It goes through properties that hold
  one value, not through a list or a reference. When a property's own name is the whole text, dot included, the
  text names that property.

A checker finds loops and sizes without opening anything out, in one visit to each model. The size of a model is a
sum over its properties: a property that holds a value counts for the size of its value model, whether or not it
is a list, and any other property counts for 1. Each model's size is computed once and kept, and a sum that has
passed 1,000 need not go on. A model that leads into a loop has no size: only the loop is reported.

How a record that holds values is checked is said in §5.3.

### 3.2 Property Semantic Attributes (1.1.0 / 1.2.0)

Every property (and every domain field type under `defaults.fields`, inherited via expansion with
the property overriding) may declare:

- **`searchable`** (`boolean`) — whether the property should be indexed for text search. Defaults to
  `true` for non-`secret`, non-reference, non-embedded `String` properties (and field types whose base is `String`),
  and `false` otherwise (including `#Model` references and `@ValueModel` embeddings). In Java
  `effectiveSearchable()` gives it.
- **`sensitivity`** (`"public"`, `"internal"`, `"personal"` or `"secret"`, from the least to the most
  sensitive) — data classification; defaults to `"internal"`. `"personal"` marks personal data (e.g. GDPR);
  `"secret"` must never be indexed or exposed through exploration APIs. The **effective sensitivity** of a
  property that holds an embedded value is the highest among its own and those of every property inside the
  value, all the way down: in the example of §3.1.1, `address` is `personal` because `street` is. That of any
  other property, a `#Model` reference included, is its own. `effectiveSensitivity` gives it in both languages.
  What it cannot know counts as `secret`: a value whose model is not there, or a word that is none of the four.
- **`unit`** (`string`) — optional unit or currency code (e.g. `"EUR"`, `"kg"`, `"ms"`, `"m"`, `"%"`).
- **`deprecated`** (`boolean`, property only) — marks a property superseded during evolution.
- **`ephemeral`** (`boolean`, property & model, 1.2.0) — marks what is never stored (see §3.3).
- **`extensions`** (`object`, domain, model & property, 1.2.0) — what a host keeps in the document for its own
  use (see §5.5).

### 3.3 Ephemeral Properties (1.2.0)

`"ephemeral": true` marks what lives in memory or on the wire only and is never stored, such as the position of a
player during a run. A property follows its model unless it says otherwise, and a model that says nothing is not
ephemeral.

```json
{
  "models": [
    {
      "name": "Vec3",
      "properties": [
        { "name": "x", "type": "Number", "required": true, "rules": [{ "type": "immutable" }] },
        { "name": "y", "type": "Number", "required": true, "rules": [{ "type": "immutable" }] },
        { "name": "z", "type": "Number", "required": true, "rules": [{ "type": "immutable" }] }
      ]
    },
    {
      "name": "RunSession",
      "properties": [
        { "name": "runId", "type": "String", "required": true, "key": true },
        { "name": "distance", "type": "Number", "unit": "m" },
        { "name": "playerPosition", "type": "@Vec3", "required": true, "ephemeral": true }
      ]
    }
  ]
}
```

While the run goes on, the record holds everything. This is the **live** record:

```json
{ "runId": "run_7", "distance": 1240, "playerPosition": { "x": 3.5, "y": 0, "z": -12 } }
```

What is **stored** leaves the position out:

```json
{ "runId": "run_7", "distance": 1240 }
```

- **The live record** is checked against the model as it stands. `required` holds there: without
  `playerPosition` it is refused.
- **The stored record** is checked against the model without its ephemeral properties. One function gives that
  model, `durableModel(model)` in TypeScript and `DomainModel.durable()` in Java, and changes nothing else in it.
  The check itself is the same: `validateInstance(stored, durableModel(model))`. Like any check, it ignores what the
  record holds beyond the model, so it does not notice an ephemeral property that was stored: a host stores the
  properties of the durable model and no others.
- **Keys** — what is stored is stored with its key. A `key` property that is ephemeral is an `ephemeralKey` error,
  unless its whole model is: the model says `"ephemeral": true` and no property says `"ephemeral": false`.

---

## 4. Field Validation & Rules

Rules in DRef are declarative validation rules attached to model properties to guarantee data integrity and business invariants.

### 4.1 Canonical Rule Inheritance from Regl

DRef does not maintain a separate, duplicate validation rule catalog. Instead, **DRef normatively adopts and inherits the generic rule catalog from the Regl Specification** ([`https://regl.dev/spec`](https://regl.dev/spec) / `regl-spec`).

All primitive rules targeting strings, numbers, booleans, collections, and dates/times are defined, typed, localized, and tested by Regl:
- **String rules**: `minLength`, `maxLength`, `length`, `pattern`, `contains`, `startsWith`, `endsWith`, `email`, `url`, `uuid`, `languageCode`, `lowercase`, `uppercase`, `trimmed`, `notEmpty`, `text`.
- **Number rules**: `greaterThan`, `greaterThanOrEqual`, `lessThan`, `lessThanOrEqual`, `positive`, `negative`, `positiveInteger`, `negativeInteger`, `multipleOf`, `precision`.
- **Temporal rules**: `dateFormat`, `isoDate`, `isoDateTime`, `isoTime`, `after`, `before`, `epoch`, `epochMillis`.
- **List / Collection rules**: `range`, `unique`.
- **Boolean rules**: `isTrue`, `isFalse`.
- **Universal rules**: `enum` (allowed values), `notNull` (presence).

Regl has no `integer` **rule**: whole-number-ness is its `INTEGER` *target type*, which DRef adopts
as the `"Integer"` field type in §3. A whole number is therefore a property's type, not something a
`Number` property opts into with a rule.

An `"Integer"` property still accepts every Number rule — an integer is a number with a whole-number
assertion laid on top, so a port is still bounded:

```json
{ "name": "port", "type": "Integer", "rules": [ { "type": "lessThan", "param": 65536 } ] }
```

For the authoritative specification of rule parameters, target types, scalar type guards, and localized messages, refer directly to the **Regl Specification**.

DRef judges a text by these rules the same way in every language:

- **`isoDate`** — a day that exists, as `2026-01-31`. `2026-02-30` is refused.
- **`isoDateTime`** — a day that exists, a `T`, and a time as `10:00` or `10:00:00`, which may carry a fraction of one
  to nine digits after its seconds. `Z` or an offset may follow, and the offset may be hours alone:
  `2026-01-31T10:00:00+01`. A blank in place of the `T` is refused.
- **`isoTime`** — a time of day from `00:00` to `23:59:59`, with or without its seconds. `99:99:99` is refused.
- **`dateFormat`** — a text in the pattern, with its numbers within their ranges: `99:99:99` is not in `HH:mm:ss`. It
  does not ask whether the month has the day, so `30/02/2026` is in `DD/MM/YYYY`. Where the day has to exist, take
  `isoDate` or the type `Date`.
- **`after`**, **`before`** — compare what `isoDate` and `isoDateTime` accept, and whole numbers of seconds or
  milliseconds written as a text. Without an offset a time is in UTC. Any other text is refused.
- **`epoch`**, **`epochMillis`** — an instant from 1970 to the start of the year 3000, so milliseconds where seconds
  belong are refused.
- **`url`** — an address that begins with `http:` or `https:` and is written as RFC 2396 has it, with letters of any
  language. A blank, a quote, a brace or a `%` without its two digits is refused. Any port is accepted.
- **`trimmed`**, **`notEmpty`** — look for spaces, tabs, line breaks and control characters (up to U+0020). A no-break
  space is a character like any other.

What is left are rare forms. A record with one of these values can pass in a browser and be refused by a server, or the
other way round:

| Rule | Only TypeScript accepts | Only Java accepts |
| :--- | :--- | :--- |
| `dateFormat` | a value in a pattern with two letters side by side that are no token, or with a quote, a bracket, a brace or a `#`: `Day 07` in `Day DD` | numbers out of range in a pattern with hours and seconds but no minutes |
| `dateFormat`, `after`, `before` | | a year with a sign: `+12026-01-01T00:00:00Z` |

A `pattern` has its own differences (§4.7).

### 4.2 Severity

Every rule evaluation produces an issue at a **severity** level:

| Severity | Effect on validation |
| :--- | :--- |
| `error` | Blocking — the result is invalid when any error-severity issue is reported. This is the **default** for every rule. |
| `warning` | Non-blocking — reported on the result but never fails validation. |

A rule instance may set `"severity": "warn"` to demote its failures from errors to warnings:

```json
{
  "name": "email",
  "type": "String",
  "rules": [
    { "type": "email", "severity": "warn" }
  ]
}
```

The validation result separates **errors** (blocking) from **warnings** (warn-only); a result with only warnings is still valid:

```json
{
  "isValid": true,
  "errors": [],
  "warnings": [
    { "field": "email", "rule": "email", "message": "Value is not a valid email address." }
  ]
}
```

### 4.3 Cross-Field Parameter References (`$field`)

As a domain extension beyond literal parameters, DRef allows parameterized rules with a **scalar parameter** (`string`, `number`) to specify a cross-field reference. A parameter of the form `"$fieldName"` is resolved, during **instance validation**, against the value of the named **sibling property in the same model**:

```json
{
  "name": "endDate",
  "type": "Number",
  "rules": [{ "type": "greaterThan", "param": "$startDate" }]
}
```

`endDate > startDate` is evaluated dynamically per instance.

Resolution rules:
- **The sibling is looked up in the same object.** Inside an embedded value (§3.1.1), `"$low"` is the property `low` of that value.
- **Unset sibling → the rule is skipped.** When the referenced property is unset in the instance (§5.3), the reference rule is inert and produces no issue. The same holds in a stored record when the property is ephemeral (§3.3), and wherever the sibling's value cannot be the rule's parameter: a text for `greaterThan`, `2.5` for `maxLength`, or for `pattern` a text that is not a regular expression or is too long (§4.7).
- **References only resolve in instance context.** `validateInstance` / `validateWrite` resolve them (including POJO paths and list-element rules); a standalone `validateProperty` call has no sibling data and skips reference rules.
- **String literals beginning with `$` are always references.** To match a literal `$`, encode it in a `pattern` regex that does not start with the sigil.

Model validation (`validateModel`) rejects malformed references. The first three errors are found on any rule, also
on one that Regl does not have or that takes no such parameter:

| Error | Key |
| :--- | :--- |
| Empty reference (`"$"`) | `fieldRef` |
| Target property does not exist in the same model | `unknownFieldRef` |
| Target is the evaluated property itself | `selfFieldRef` |
| Target is a list or an embedded value, or its builtin type does not fit the rule's parameter (a number-parameter rule needs a `Number` sibling, a string-parameter rule a `String` sibling) | `fieldRefType` |

### 4.4 Domain Governance & Temporal Formats

In addition to generic Regl validation rules, DRef defines domain-level attributes that govern lifecycle, mutability, and formats:
- **`key: true`**: Identifies one or more properties forming the primary identity of an entity.
- **`id`**: An optional string a host gives a property as its own stable identity, so that it can tell a renamed property from a new one. DRef carries it through and never reads it; two properties of one model do not share one.
- **`immutable`** (`{ "type": "immutable" }` in `rules`): Forbids modification of this property after initial creation (write-guard).
- **`authority`**: Specifies whether the property/model originates from `client`, `internal`, or `external` sources.
- **Domain Formats (`defaults.formats`)**: Binds domain-wide temporal rules (`Date`, `DateTime`, `Time`). When configured as `epoch` or `epochMillis`, temporal values are validated as whole-number timestamps since the Unix epoch rather than standard ISO strings.

### 4.5 Rules in Context — Worked Example

A complete model combining Regl rules with DRef domain metadata:

```json
{
  "name": "Customer",
  "authority": "client",
  "properties": [
    {
      "name": "email",
      "type": "String",
      "required": true,
      "key": true,
      "rules": [
        { "type": "email", "severity": "warn" },
        { "type": "lowercase" },
        { "type": "trimmed" }
      ]
    },
    {
      "name": "age",
      "type": "Number",
      "required": false,
      "rules": [
        { "type": "positiveInteger" },
        { "type": "greaterThanOrEqual", "param": 18 },
        { "type": "lessThan", "param": 150, "severity": "warn" }
      ]
    },
    {
      "name": "tags",
      "type": "String",
      "list": true,
      "required": false,
      "rules": [
        { "type": "range", "param": { "min": 1, "max": 5 } },
        { "type": "unique" },
        { "type": "trimmed" }
      ]
    }
  ]
}
```

Validating this instance:

```json
{
  "email": "USER@Example.com ",
  "age": 12,
  "tags": []
}
```

produces:

```json
{
  "isValid": false,
  "errors": [
    { "field": "email", "rule": "lowercase", "message": "Value must be all lowercase." },
    { "field": "email", "rule": "trimmed", "message": "Value must not have leading or trailing whitespace." },
    { "field": "age", "rule": "greaterThanOrEqual", "message": "Value must be greater than or equal to 18." },
    { "field": "tags", "rule": "range", "message": "List must have at least 1 items, found 0." }
  ],
  "warnings": [
    { "field": "email", "rule": "email", "message": "Value is not a valid email address." }
  ]
}
```

### 4.6 Extending the Catalog

Because DRef inherits its rules from Regl, in Java custom rules are registered directly via Regl's extension point (`RuleEvaluators.register(...)`) and become available across DRef domain documents and builders without modifying the DRef specification. Custom rule registration is currently supported in Java only; `dref-ts` evaluates the built-in catalog.

### 4.7 Rules That Cannot Run

A rule that no value could ever be checked against is an error of the document, not of the data:
`validateModel` and `validateDomain` report it, so a document that validates never fails later on one
of its rules.

| Error | Key |
| :--- | :--- |
| The rule's `type` is not a rule of Regl's catalog (nor, in Java, a custom rule registered with Regl) | `unknownRule` |
| The rule targets another type than the property's values, e.g. `positive` on a `String`, or `range` / `unique` on a property that is not a list | `ruleType` |
| A `pattern` that fits the property, but whose parameter is not a regular expression or is longer than Regl's 1000 characters | `rulePattern` |
| The parameter is not one the rule takes: it is missing or `null`, an empty text, or of another type than Regl's catalog says; it is given to a rule that takes none, such as `email` or `text`, or to the marker `immutable`; it has a fraction, for `minLength`, `maxLength`, `length` or `precision`; an `enum` is not a list of one text or more; a bound of a `range` is not a whole number from 0 up, or its `min` is above its `max` | `param` |

A rule's target is its `targetType` in Regl's catalog. It fits a property when:

- **`String`, `Date`, `DateTime`, `Time`** — a `STRING` rule. Under a domain format `epoch` or
  `epochMillis` (§5.1) a temporal value is a number of seconds or milliseconds instead, and its rules
  are the `DATETIME` rules (`epoch`, `epochMillis`); `validateDomain` applies the domain's formats,
  `validateModel` only those it is given.
- **`Number`** — a `NUMBER` rule; **`Integer`** — a `NUMBER` or `INTEGER` rule (§4.1);
  **`Boolean`** — a `BOOLEAN` rule.
- **any type** — an `ANY` rule (`enum`, `notNull`). `enum` compares texts: on a number or a boolean it refuses
  nothing.
- **a list** (`"list": true`) — a `LIST` rule (`range`, `unique`) applies to the list itself, and so does
  `notNull`; every other rule applies to each element and must fit the element's type.

A rule a property gets from its field type (§5.1.1) or from the key it references (§3.1) must fit it
too, and is reported on the property that gets it. Only `param` and `fieldRef` (§4.3), which are wrong on any
property, are reported where the rule is written: on its property, or at `defaults.fields.<name>`.

`immutable` is DRef's marker, not a rule (§2.2), and a `pattern` whose parameter names a sibling (`$field`, §4.3) is
not compiled. Each language compiles a pattern with its own engine: keep to the syntax they share, which Regl's README
lists. `\p{L}` is not in it, for example: it matches any letter in Java, and in TypeScript the text `p{L}`. Nor is
`(?i)`, which is a `rulePattern` error in TypeScript. Where the type of a property is not known, because its model or
its field type is not declared, nothing tells whether a rule fits it: that is no `ruleType` error, nor a
`fieldRefType` error on a rule that names the property.

### 4.8 Equal Values

Two JSON values are **equal** when they hold the same data: numbers by their value (`1` and `1.0` are equal),
lists element by element and in order, objects whatever the order of their keys. Inside an object, a key whose
value is `null` is not the same as an absent key.

This is what `unique` compares the elements of a list by, what tells whether a write changes a property (§5.3),
and what tells whether two documents differ (§5.4).

---

## 5. Domain Documents

A **Domain Document** is the *primary artifact* in DRef. It defines a bounded business domain: its name,
conventions, the **scopes** that organize the domain (optional), and the models that make up the domain.
`scopes` and `models` are **siblings** at the top level; a model may reference a scope by name via its
`scope` attribute.

```json
{
  "$schema": "https://dref.dev/schemas/v1/domain.json",
  "name": "Commerce",
  "version": "1.0.0",
  "description": "Core e-commerce concepts",
  "defaults": {
    "formats": {
      "date": "YYYY-MM-DD",
      "time": "HH:mm:ss",
      "dateTime": "YYYY-MM-DDTHH:mm:ssZ"
    }
  },
  "scopes": [
    { "name": "catalog", "description": "Products and pricing" },
    { "name": "orders", "description": "Orders and payments" }
  ],
  "models": [
    {
      "name": "Product",
      "scope": "catalog",
      "authority": "internal",
      "properties": [
        { "name": "id", "type": "String", "required": true, "key": true },
        { "name": "title", "type": "String", "required": true }
      ]
    },
    {
      "name": "PaymentIntent",
      "scope": "orders",
      "authority": "external",
      "mapsFrom": [
        {
          "name": "Stripe PaymentIntent",
          "provider": "Stripe",
          "version": "1.0.0",
          "description": "Maps a Stripe PaymentIntent API object onto the DRef external PaymentIntent.",
          "fields": [
            "id",
            "status",
            { "from": "order_id", "to": "orderId" },
            { "from": "amount", "transform": [{ "type": "divide", "param": 100 }] }
          ]
        }
      ],
      "properties": [
        { "name": "id", "type": "String", "required": true, "key": true },
        { "name": "status", "type": "String", "required": true },
        { "name": "orderId", "type": "String", "required": true },
        { "name": "amount", "type": "Number", "required": true }
      ]
    },
    {
      "name": "SystemConfig",
      "authority": "internal",
      "count": { "max": 1 },
      "properties": [
        { "name": "key", "type": "String", "required": true }
      ]
    }
  ]
}
```

### 5.1 Domain Document Attributes

| Attribute | Required | Description |
| :--- | :--- | :--- |
| **`$schema`** | no | Schema URL. Points to `https://dref.dev/schemas/v1/domain.json` for machine-readable validation. |
| **`name`** | **yes** | Human-friendly domain name. |
| **`version`** | no | Semantic version of this domain document. |
| **`description`** | no | Short description of the domain's scope. |
| **`defaults`** | no | Domain-wide conventions. Extensible object — future global properties are siblings of `formats`. |
| **`defaults.formats`** | no | Lexical format conventions for the `Date`, `Time`, and `DateTime` field types within this domain. Each slot is a dref token pattern (`YYYY MM DD HH mm ss`), the named form `iso8601`, or the named epoch forms `epoch`/`epochMillis`. |
| **`defaults.fields`** | no | Domain field types — named, reusable field definitions referenced from a property's `type`. |
| **`scopes`** | no | Array of scopes that organize the domain's models. Optional — a document may declare models with no scope at all. |
| **`models`** | no | Array of DRef models belonging to the domain. Models are declared at the top level and may reference a scope by name. |
| **`extensions`** | no | Optional (1.2.0): what a host keeps in the document for its own use (see §5.5). |

The `defaults` block is intentionally extensible: future global properties — for example a domain-wide
`authority`, `ttl`, or default currency — are added as siblings of `formats`. The JSON Schema
(`dref-spec/domain.schema.json`) sets `additionalProperties: true` on `defaults` so new properties are
automatically permitted without a schema version bump.

Each of `date`, `time` and `dateTime` accepts one of three forms:

- **dref token pattern** — e.g. `"YYYY-MM-DD"`, `"HH:mm:ss"`, `"YYYY-MM-DDTHH:mm:ssZ"`. Values are
  `String`s parsed against the pattern. The tokens are `YYYY`, `MM`, `DD`, `HH`, `mm` and `ss`; any other
  character stands for itself, letters, quotes and brackets too.
- **`"iso8601"`** — the ISO-8601 representation of that value kind (`YYYY-MM-DD`, `HH:mm:ss`,
  `YYYY-MM-DDTHH:mm:ssZ` respectively).
- **`"epoch"` / `"epochMillis"`** — Unix seconds / milliseconds. Values are **whole `Number`s**, not
  strings, and negative before 1970; `formats.dateTime` is the conventional place for these.

A named form is written exactly like this: any other text, `"Epoch"` for example, is a token pattern.

Named forms are honored by both validators and mappers: under an `epoch`/`epochMillis` format a
`Date`/`Time`/`DateTime` instance value is accepted when it is a whole number (anything else, a string
or a fractional number, is a `format` error), and a `formatDate` transform emits a number. An absent
slot falls back to the ISO standard.

A `DateTime` in the ISO form, `YYYY-MM-DDTHH:mm:ssZ`, may carry a fraction of a second after its
seconds, one to nine digits: `"2026-09-08T10:00:00.250Z"`. `Z` is a literal, so a value with an offset
is not in this form, and no other format takes a fraction: a `Time` is `HH:mm:ss` and a `Date` is
`YYYY-MM-DD`, exactly. A `formatDate` transform reads the fraction and writes its result to the second.

#### 5.1.1 Domain Field Types

`defaults.fields` declares named **domain field types** — reusable field definitions that a model's
property references via its `type` attribute. A declaration binds a base builtin type, an optional `list`
flag, and optional rules. Declaring a field type once and referencing it from many models keeps
strong invariants (e.g. *"an email is a trimmed, lowercase, valid email address"*) in one canonical place.

Each field type is an object:

| Attribute | Required | Description |
| :--- | :--- | :--- |
| **`type`** | **yes** | Base builtin field type (`String`, `Number`, `Integer`, `Boolean`, `Date`, `DateTime`, `Time`) **or** another declared field type. |
| **`list`** | no | When `true`, every property referencing this field type is a list. |
| **`rules`** | no | Rule catalog entries applied to every property referencing this field type. |
| **`description`** | no | Human-readable explanation of this field type. |
| **`searchable`** | no | Default `searchable` hint inherited by properties referencing this field type. |
| **`sensitivity`** | no | Default `sensitivity` inherited by properties referencing this field type. |
| **`unit`** | no | Default `unit` inherited by properties referencing this field type. |

```json
{
  "$schema": "https://dref.dev/schemas/v1/domain.json",
  "name": "Identity & Access",
  "defaults": {
    "fields": {
      "emailAddress": {
        "type": "String",
        "rules": [
          { "type": "email" },
          { "type": "lowercase" },
          { "type": "trimmed" }
        ]
      },
      "userHandle": { "type": "emailAddress" }
    }
  },
  "models": [
    {
      "name": "User",
      "properties": [
        { "name": "id", "type": "String", "key": true },
        { "name": "email", "type": "emailAddress", "required": true }
      ]
    }
  ]
}
```

Rules:

- **Plain identifiers** — field type names match `^[a-zA-Z][a-zA-Z0-9_]*$`. The `#` and `@` prefixes are
  reserved for model references and embedded values, neither of which can be the base of a field type; field
  types are domain-scoped and shadowing a builtin field type name is an error.
- **Pure expansion** — a field type reference is sugar for its resolved definition: the property becomes
  the base builtin `type`, its effective `list` flag is the property's `list` **or** the field type's, and
  its effective rules are the field type's rules (inherited first) **followed by** the
  property's own rules. Validators and mappers never see the reference — they operate on the
  expanded property.
- **Field types can build on field types** — e.g. `userHandle` above extends `emailAddress`. References
  are resolved depth-first and **cycles are invalid**.
- **Validation** — `validateDomain` reports an undeclared property field type reference, an undeclared
  field type base, a cycle, or a builtin shadow as validation errors (§5.6). The Java parser expands field
  types at parse time (`DrefDomain.from`) and throws on an unresolvable reference, exactly like the
  TypeScript `resolveModels`/`resolveFieldTypes` helpers.
- **Machine-checked everywhere** — the JSON Schema enforces the object shape, while the validators (not
  the JSON Schema) enforce that a field type name does not match a builtin and that every reference resolves;
  nothing is enforced by convention.

### 5.2 Scopes

A **Scope** groups related models — typically by bounded context or subdomain — within a document. Scopes
and models are siblings: a scope simply gives a name that models reference via their `scope` attribute. The
scope is a lightweight membership marker, **not** an ownership container — a model without a `scope`
attribute belongs to the domain directly. A model's scope reference must match a declared scope name; an
`unknown scope` reference is a validation error. Where a model needs to be addressed outside the document
(logs, APIs, mapping references) it is addressed as `<domain>/<scope>/<model>` (or `<domain>/<model>` when
unscoped).

| Attribute | Required | Description |
| :--- | :--- | :--- |
| **`name`** | **yes** | Lowercase kebab-case scope identifier matching `^[a-z0-9_-]+$` (e.g. `catalog`, `orders`). Unique within the domain. |
| **`description`** | no | Short description of this scope's purpose. |

### 5.3 Validating Instances and Writes

A document's models are enforced at runtime by the reference validators two ways. `validateInstance(data, model)`
checks a record, whoever supplies it. `validateWrite(data, model, writer)` checks it in the same way, and also
that the writer may set what the record sets.

**What a record has to hold.** A record is an object. Anything else in its place, `null` or a list for example, is
one `required` error, with the model's name as its `field`. Each property of the model is looked up in the record by
its whole name. What the record holds beyond the model is ignored.

- **Unset** — a property is unset when it is absent, `null` or the empty text `""`; on a list or an embedded value,
  `""` is not unset but a wrong type. An unset property that is `required` is one `required` error, and nothing else
  is checked on it. On one that is not `required` only the rule `notNull` is checked: it refuses an absent property
  and `null`, not `""`. `key: true` alone does not make a property required.
- **Type** — a value of another type than the property's is one `type` error, and none of its rules is evaluated:
  a `Number` that holds `"12.5"`, an `Integer` that holds `5.5`, a `Boolean` that holds `"yes"`.
- **Dates and times** — a `Date`, `Time` or `DateTime` takes a `String` or a parsed date/time value of the
  language. With a domain's `defaults.formats` supplied to the validator, a property whose format is `epoch` or
  `epochMillis` takes a whole number instead (§5.1). A `String` has to be in the declared format, or in the ISO form
  when the domain declares none; a miss is a `format` error, and none of the property's rules is evaluated. A day or
  a time that does not exist, `2026-02-30` for example, is a miss. Given no formats at all, the TypeScript validator
  uses the ISO forms, and the Java validator takes any `String`.
- **Rules** — each rule that refuses the value is one error, or one warning (§4.2), named by the rule's `type`:
  `email`, `lessThan`.
- **Lists** — anything but a list is one `type` error. `range`, `unique` and `notNull` judge the list itself, and
  every other rule each element. An element is never unset: `null` in a list is a `type` error, and `""` in a list
  of `String` is a text like any other.
- **Embedded values** — anything but an object is one `type` error. The properties of the value model are checked
  in it in the same way, all the way down. When the value model is not there to check the value against, that is an
  `unknownEmbeddedValue` error: a value that was not checked never passes.
- **Paths** — the `field` of an error says where it is: `email`, `tags[2]`, `address.city`,
  `stops[0].address.city`. An error about a whole list is at the list: `tags`.

**Who may write it.** `validateWrite` then reports:

- **`authority`** — on each property **present in the payload**, also as `null`, whose effective authority is not
  `writer` (`client`, `internal` or `external`). The effective authority is the property's own when it declares one,
  otherwise the model's, which defaults to `internal`. Properties the payload does not hold are not concerned, so the
  same function guards both create and update writes. A `null` writer skips this check.
- **`immutable`** — on each `immutable` property that the write changes, always as an error: the marker has no
  severity. This takes the `previous` state of the record: without it nothing tells what changes, and `immutable` is
  not checked.

With a `previous` state (for full-object `PUT` replacements), both are checked only on the properties that change:
added, removed, or given a value that is not equal to the previous one (§4.8). A property that is `null` on one side
and absent on the other has not changed.

An embedded value is written whole. Its errors of `authority` and `immutable` are on the property that holds it, and
the `immutable` rules inside the value do not keep it from being replaced by another.

With the option `requireUnowned` set to `false`, neither `required` nor `notNull` is checked on a property that
belongs to another writer: a gateway can check what a client sends before the server adds its own part. A value that is
there is still checked whole. Without a writer the option changes nothing. Reference implementations expose `OrThrow`
variants and `onInvalid` callbacks for `validateWrite`, mirroring `validateInstance`.

The order in which errors are reported has no meaning.

### 5.4 Compatibility Checking (1.1.0 / 1.2.0)

`diffCompatibility(before, after)` in TypeScript and `DrefCompatibility.diff(before, after)` in Java compare two
versions of a domain and list what changed. Each change has a `code`, the `model` and the `property` it is about, and
a severity:

- **`BREAKING`** — records, readers or writers of the old version may fail with the new one.
- **`NON_BREAKING`** — what worked before still works.
- **`UNKNOWN`** — DRef cannot tell. Only changes in extensions (§5.5) are unknown.

`isDomainCompatible(changes)` in TypeScript and `DrefCompatibility.isCompatible(changes)` in Java answer `true` when
every change is `NON_BREAKING`.

| What changes | `BREAKING` | `NON_BREAKING` |
| :--- | :--- | :--- |
| A model is removed / added | `modelRemoved` | `modelAdded` |
| A model's `scope` | `modelScopeChanged` | |
| A model's `authority` | `modelAuthorityChanged` | |
| A model's `ttl` is shorter, or set where there was none / longer, or removed | `ttlShortened` | `ttlLengthened` |
| A model's `count.min` is raised / lowered | `countMinRaised` | `countMinLowered` |
| A model's `count.max` is lowered, or set where there was none / raised, or removed | `countMaxLowered` | `countMaxRaised` |
| A model becomes ephemeral / durable | `modelMadeEphemeral` | `modelMadeDurable` |
| A model is deprecated / no longer deprecated | | `modelDeprecated` / `modelUndeprecated` |
| A model's `display` / `description` | | `modelDisplayChanged` / `modelDescriptionChanged` |
| A mapping is removed / added (another name is both) | `mappingRemoved` | `mappingAdded` |
| A property is removed | `propertyRemoved` | |
| A property is added: `required` / not `required` | `requiredPropertyAdded` | `propertyAdded` |
| The type of a property's values | `propertyTypeChanged` | |
| The format of a `Date`, `DateTime` or `Time` property (`defaults.formats`, §5.1) | `propertyFormatChanged` | |
| The model a `#Model` property refers to | `propertyReferenceChanged` | |
| The model an `@ValueModel` property holds | `propertyEmbeddedValueChanged` | |
| A property's `list` / `key` | `propertyListChanged` / `propertyKeyChanged` | |
| A property becomes `required` / optional | `propertyMadeRequired` | `propertyMadeOptional` |
| A property becomes `immutable` / mutable | `propertyMadeImmutable` | `propertyMadeMutable` |
| A property's effective authority | `propertyAuthorityChanged` | |
| A property becomes ephemeral / durable | `propertyMadeEphemeral` / `propertyMadeDurable` (see below) | `propertyMadeDurable` |
| A property's own `sensitivity` is higher / lower | `sensitivityTightened` | `sensitivityRelaxed` |
| A property is deprecated / no longer deprecated | | `propertyDeprecated` / `propertyUndeprecated` |
| A property's `unit` | | `propertyUnitChanged` |
| `relation.as` is removed / renamed / added | `relationRemoved` / `relationRenamed` | `relationAdded` |
| `relation.inverse` is removed / renamed / added | `inverseRelationRemoved` / `inverseRelationRenamed` | `inverseRelationAdded` |
| A rule is added: `error` / `warn` | `ruleAdded` | `ruleAdded` |
| A rule is removed | | `ruleRemoved` |
| A rule goes from `warn` to `error` / from `error` to `warn` | `rulePromotedToError` | `ruleDemotedToWarn` |
| The parameter of a rule that is now an `error`: accepts less / accepts all it did | `ruleTightened` | `ruleRelaxed` |
| The parameter of a rule that is now a `warn` | | `ruleChanged` |

- **What is compared** — the models after expansion of field types and references (§3.1, §5.1.1), so a rule added to a
  field type is reported on each property that has it. A property that follows its model in `authority` or `ephemeral`
  changes with it, and is reported too. Values are compared as in §4.8, a `ttl` by its duration
  (`1M` is `30d`), and an attribute that says its default is no change: `"count": { "min": 0 }`,
  `"severity": "error"` or `"param": null`. Blanks around a `display`, a `description` or a `unit` make no
  difference, and a blank one is none. What the table does not name is not compared.
- **Formats** — `defaults.formats` is compared on each `Date`, `DateTime` and `Time` property that keeps its type: a
  format that no property uses makes no change. The formats are compared as they apply, so an absent slot, `iso8601`
  and the ISO pattern of the slot are one format. Any other change is `BREAKING`: the values stored and sent so far
  are written in the old one.
- **Added or removed whole** — a model that is added or removed is one change, and so is a property. What it holds,
  such as its rules and extensions, is not reported separately.
- **Embedded values** — a change inside a value model is reported once, on that model, not on the properties that
  hold it. Two different value models are of the same type here: only `propertyEmbeddedValueChanged` is reported.
- **Durable** — `propertyMadeDurable` is `BREAKING` when the property is `required` and other properties of the model
  were already stored: the records stored so far do not have it.
- **Parameters** — `enum`, `range`, `minLength`, `maxLength`, `greaterThan`, `greaterThanOrEqual`, `lessThan`,
  `lessThanOrEqual`, `after` and `before` can be compared. Any other change of a parameter counts as `ruleTightened`,
  and so does a parameter that is or was a reference to a sibling (`$field`). A `range` is compared by its bounds, and
  without a `min` it starts at 0. `after` and `before` are compared as texts, which is the order of time for dates that
  begin with the year, as the ISO forms do. When a property has the same rule more than once, a rule without an equal on
  the other side is reported as added or removed.

**Extensions.** A block that is added, removed or changed is one change with the code `extensionChanged`, the
severity `UNKNOWN` and its key as `extension`. It is reported where it stands: on the domain (without `model` and
`property`), on a model or on a property. A caller who knows an extension can judge it: the third argument of the
comparison gives, by key, a function that receives the block before and after, one of them missing when it was added or
removed, and answers `BREAKING` or `NON_BREAKING`. After any other answer the change stays `UNKNOWN`.

```ts
const changes = diffCompatibility(before, after, {
  'acme.storage': (was, is) => (was?.table === is?.table ? 'NON_BREAKING' : 'BREAKING')
});
```

### 5.5 Extensions (1.2.0)

An extension is what a host keeps in a document for its own use. The domain, a model and a property may each have an
`extensions` object. A storage host, for example, can keep there the names of its tables and columns:

```json
{
  "name": "Order",
  "extensions": { "acme.storage": { "table": "orders" } },
  "properties": [
    { "name": "id", "type": "String", "key": true },
    { "name": "placedAt", "type": "DateTime", "extensions": { "acme.storage": { "column": "placed_at" } } }
  ]
}
```

- **Keys** are `<owner>.<name>`, so that two hosts do not use the same one: lowercase letters, digits and hyphens in
  each part, and at least one dot, such as `acme.storage` or `com.acme.storage`.
- **Values** are objects. What they hold is up to the owner.
- **Errors** — a block with any other key or value is an `extensionFormat` error, one for each block. Keys that start
  with `dref.` are reserved for this specification, which defines none so far, so they are errors too.
- **DRef carries extensions and says nothing about them**: reading and writing a document keeps them as they are, and
  no check of a record looks at them. A comparison of two documents tells that one changed (§5.4).

### 5.6 Errors of a Document

`domain.schema.json` checks the shape of a document: which attributes it has and what kind of value each takes.
`validateDomain` checks what the document means. A document has to pass both.

These are the errors `validateDomain` reports. Each has the `rule` that is broken and the `field` it is about. One
error does not hide another: each line below is judged for itself. The first is the exception. A document with a
`shape` error has no others, because what it means cannot be told.

| `rule` | `field` | What is wrong |
| :--- | :--- | :--- |
| `shape` † | the place | The value of an attribute is of another kind than the schema says (a text where a list belongs), or none of the words it may be (`"severity": "warning"`), or a property has no name. The place is written `models[0].properties[1].rules`. |
| `required` † | `name` | The domain has no name, or a blank one. |
| `pattern` | `defaults.formats.<slot>` | The format is blank. |
| `pattern` † | `scopes[<name>]` | The scope's name is not in the form of §5.2. |
| `duplicateScope` | `scopes[<name>]` | An earlier scope has the same name. |
| `extensionFormat` | `extensions`, `<Model>` or `<Model>.<property>` | A key or a value of an `extensions` object is not in the form of §5.5. |
| `pattern` † | `defaults.fields.<name>` | The field type's name is not a plain identifier (§5.1.1). |
| `shadowBuiltin` † | `defaults.fields.<name>` | The field type has the name of a builtin type. |
| `required` † | `defaults.fields.<name>` | The field type has no `type`. |
| `unknownFieldType` † | `defaults.fields.<name>` | The field type's base is neither a builtin nor a declared field type. |
| `fieldTypeCycle` † | `defaults.fields.<name>` | The field type's base leads back to the field type itself. |
| `param` †, `fieldRef` † | `defaults.fields.<name>` | A rule of the field type has a wrong parameter (§4.7), or a `"$"` without a name (§4.3). |
| `duplicateModel` | `<Model>` | An earlier model has the same name. The earlier one is meant wherever the name is used. `relationTargetKey` and `relationNameCollision` are not judged for the later one. |
| `unknownScope` | `<Model>` | The model's scope is not declared. |
| `unknownFieldType` † | `<Model>.<property>` | The property's type is neither a builtin nor a declared field type. |
| `modelReference` †, `unknownModelReference` † | `<Model>.<property>` | What follows `#` is not a model name, or the model is not declared (§3.1). |
| `embeddedValue` †, `unknownEmbeddedValue` † | `<Model>.<property>` | What follows `@` is not a model name, or the model is not declared (§3.1.1). |
| `embeddedValueNotValue`, `embeddedValueCycle` | `<Model>.<property>` | §3.1.1 |
| `embeddedValueTooLarge` | `<Model>` | §3.1.1 |
| `embeddedValueAuthority`, `embeddedValueEphemeral` | `<ValueModel>` or `<ValueModel>.<property>` | §3.1.1. One error where it is declared, however many properties hold the value. |
| `relationTargetKey` | `<Model>.<property>` | A `relation` with an `as` or an `inverse` leads to a model that does not have exactly one `key` property. |
| `relationNameCollision` | `<Model>.<property>` | `as` or `inverse` is already the name of a property or of another relation (§3.1). |

A model's own errors have a `field` that does not name the model. `validateModel` finds them too, as far as they show
in the model alone, and `validateMappingDefinition` finds those of the last two rows in one mapping.

| `rule` | `field` | What is wrong |
| :--- | :--- | :--- |
| `pattern` | `name`, `scope` or `ttl` | The attribute is not in the form of §2.1. A blank `ttl` is none. |
| `greaterThanOrEqual` † | `count` | `min` is below 0. |
| `range` † | `count` | `max` is below 0 or below `min`. |
| `required` | `key` | An entity has no `key` property (§2.2). |
| `duplicateProperty` | `<property>` | An earlier property of the model has the same name. |
| `embeddedValueKey` | `<property>` | §3.1.1 |
| `ephemeralKey` | `<property>` | §3.3 |
| `invalidRelation` | `<property>` | A `relation` on a property that is not a `#Model` reference. |
| `invalidRelationName` | `<property>` | `as` or `inverse` is not in the form of §3.1. A blank one is none. |
| `unknownRule`, `ruleType`, `rulePattern`, `param` † | `<property>` | §4.7 |
| `fieldRef` †, `unknownFieldRef`, `selfFieldRef`, `fieldRefType` | `<property>` | §4.3 |
| `pattern`, `unknownDisplayProperty`, `embeddedValueDisplay` | `display` | §2.6 |
| `unknownMappingTarget`, `unknownTransform` †, `param` † | `mapsFrom.<mapping>` | §6.2 |
| `duplicateFrom` | the source field | §6.2 |
| `required` † | `name`, `from` or `to` | A mapping has no name, or a field mapping has no `from`, or several and no `to`. A blank text is none. |

`validateDomain` also reports warnings. They do not make a document invalid, and a document with errors has them too.

| `rule` | `field` | What is ignored |
| :--- | :--- | :--- |
| `unknownAttribute` | the place | An attribute that DRef does not have, such as a misspelled one: `models[0].properties[1].requierd`. One that is `null` is none. What `defaults` holds beside `formats` and `fields` (§5.1), what an extension holds (§5.5) and the `param` of a rule or a transform are not looked at. |

The schema is stricter in two ways. It refuses an attribute that DRef does not have, which is only a warning here. And
it refuses `null` in place of an attribute, which `validateDomain` takes as absent.

† An implementation that reads a document into its own objects before it checks it may refuse the document instead,
with an exception that says why, when those objects cannot hold it. The Java implementation does. The exception then
names the attributes that DRef does not have.

---

## 6. Foreign Mappings (`mapsFrom`)

A **Mapping Definition** describes how a *foreign* payload can be imported onto its containing model. It is
always embedded inside the model via the `mapsFrom` array — there are **no standalone mapping documents**.
A mapping contains only the mapping information: which incoming fields to read, which target properties to
write, and an optional transform chain per field. Validating the incoming object is **not** part of the
mapping — validate it against its own model document first.

### 6.1 Mapping Definition Attributes

| Attribute | Required | Description |
| :--- | :--- | :--- |
| **`name`** | **yes** | Source model name as presented by the provider (e.g. `Stripe PaymentIntent`). |
| **`provider`** | no | Origin system (e.g. `Stripe`). |
| **`version`** | no | Semantic version of the source model or its API. |
| **`description`** | no | Short description of what is being mapped. |
| **`fields`** | **yes** | Field mappings — the only behavioral content of the definition. |

### 6.2 Field Mappings

- **Bare string** — 1:1 copy: the source field is read and written onto a same-named target property, untouched.
- **Object** — `{ "from": ..., "to"?: ..., "transform"?: [...] }`. `from` is required — a source field, **or an array
  of source fields**: the transform chain then starts from the array of their **present values** in declared order
  (absent/`null` sources are skipped; when none is present the value is `null`, as for a single source that is
  absent), and `to` is then **required**. For a single `from`, `to` defaults to `from` when omitted; `transform`
  is a chain applied left to right — bare strings stand for parameterless transforms, objects are
  `{ "type": ..., "param": ... }`.

A multi-field `from` is typically combined with a `join` step (see the transformation catalog) to assemble one
string from several sources:

```json
{ "from": ["firstName", "lastName"], "to": "fullName", "transform": [{ "type": "join", "param": " " }] }
```

`join` skips absent/`null` sources (`["Ada", null]` + `" "` → `"Ada"`), and a multi-field `from` with **no**
transform copies the array of present values onto the target as a list.

The target may be a path into an embedded value (§3.1.1), so that a flat payload can fill one:

```json
{ "from": "shipping_city", "to": "address.city" }
```

`from` is not a path: it is the whole name of a field of the payload.

Since DRef 1.1.0, `validateModel` and `validateDomain` check that every field mapping in `mapsFrom`
targets a property declared on the containing model, or inside a value it holds (`to` when given, otherwise
the bare string or single-field `from`). A missing target is reported as an error with rule
`unknownMappingTarget` on field `mapsFrom.<mappingName>`. The same field has the errors of a transform that is
not in the catalog (`unknownTransform`) and of a parameter that is missing or `null`, of another type than the
catalog says, or given to a transform that takes none (`param`). In an object the parts count too: `pattern` is a text
that is not empty, `replacement` a text, and `start` and `end` are whole numbers from 0 up. Only `pattern` has to be
there. A mapping reads each source field once: a second time is a `duplicateFrom` error on that source field.

### 6.3 Runtime Behaviour

The mapper is **pure**: it never changes the payload. For each field mapping, in the order of `fields`: 1) the
field value is read from the incoming payload — or, for an array `from`, the array
of present source values is assembled; 2) its transform chain runs
left to right (`default` / `constant` / `custom` operate on missing values too); 3) the result is written to
the target property (`to`, or `from` when omitted). The mapper performs **no validation** of the incoming
object — validating it against its own model document is the caller's responsibility. Only a payload that is no object
gives no record, but one `required` error with the mapping's name as its `field`.

A target inside a value, such as `address.city`, creates the value when the first of its properties is written and
leaves its other properties as they are; anything there that is not an object is replaced. A `null` result is not
written inside a value, so a payload without an address leaves `address` unset. Only the target model tells that
`address.city` is a place inside a value. A mapper that is not given the model takes every target as the whole name of a
property, whatever is in it.

A transform that cannot be applied to a value leaves it as it came: `upperCase` on a number, `toNumber` on
`"12 kg"`, `join` on a text, or `multiply` when the result is too large for a `Number`. A number that `toString` or
`join` turns into text is written as in a label (§2.6).

The mapper is aware of the domain it is importing into: a `formatDate` step is parameterized only by its
**source** format (`"unix"` or a dref token pattern), and the **output** format is resolved from the
domain's `defaults.formats` for that field type, else the ISO standard (dref tokens `YYYY MM DD HH mm ss`). Into a
property that is no `Date`, `Time` or `DateTime` it writes a `DateTime`.
Named outputs are honored too: `iso8601` renders that value kind's ISO pattern, while `epoch`/`epochMillis`
render whole-number Unix seconds / milliseconds (the mapped value is a `Number`, not a string).

In a source format each token stands once at most and is exactly its digits: `DD/MM/YYYY` reads `03/02/2026`, with or
without blanks around it, but not `3/2/2026`. A part the format does not have is the first there is: `MM/YYYY` gives
the 1st of the month, `HH:mm` gives `00` seconds and a format without a year 1970. A text that is not in the source
format, or that names a day or a time that does not exist (`31/02/2026`, `24:00`), stays as it came. So does a number
that leads outside the years 0000 to 9999, where a text is to be written.

Reference mappers: Java `DrefMapper.map(source, mapping, customResolver, targetModel, formats)`,
TypeScript `mapInstance(source, mapping, { custom, targetModel, formats })` from `@dref/validator`. What follows the
mapping may be left out: without the target model and the formats, `formatDate` writes a `DateTime` in the ISO form.
A `custom` transform is a function that the caller gives for its parameter: a `Function<Object, Object>` in Java, a
callback in TypeScript. No class or function is looked up by its name.

**Transforms:** strings: `lowerCase`, `upperCase`, `trim`, `stripPrefix`, `stripSuffix` plus
`prefix`, `suffix`, `replace`, `substring`, `join` (array-level: joins a multi-field `from`); numbers: `multiply`,
`divide`, `abs`, `round`, `roundTo`; coercion: `toNumber`, `toString`, `toBoolean`; temporal: `formatDate`;
common: `default`, `constant`, `custom`.
The full catalog, with what each transform does and the parameter it takes, is published at
`https://dref.dev/transformations-catalog.json`.

---

## 7. Machine-Readable Endpoints

Public artifacts hosted at `dref.dev`:

- **Complete Specification**: `https://dref.dev/specification.json`
- **Validation Rules Catalog** (Regl): `https://regl.dev/catalog.json`
- **Transformations Catalog**: `https://dref.dev/transformations-catalog.json`
- **Markdown Specification**: `https://dref.dev/SPECIFICATION.md`
- **Domain Document Schema** (v1): `https://dref.dev/schemas/v1/domain.json`

---

## 8. Shared Cases

The folder `conformance/` of the DRef repository, beside this text, holds documents, records, writes, mappings and
comparisons, each with the answer this specification asks for. Every implementation runs them all in its tests. The
text decides: a case that disagrees with it is a mistake to correct.

No function changes what it is given: a document, a record and a payload are the same after every check, comparison
and mapping.
