# dref-validator

TypeScript reference implementation of the DRef domain-modeling and validation specification,
published on npm as **`@dref/validator`**.
Lightweight, zero-dependency, built for frontend forms, input validation, and Node services. It
includes validation, mapping, domain-document composition helpers, compatibility diffing, sample
domains, and coherence hints.

The canonical DRef specification, domain schema, transformation catalog, and example domain
documents live in [`dref-spec`](../dref-spec). The canonical validation rule catalog lives in
[regl](https://regl.dev). This library mirrors those catalogs in code; see the keep-in-sync rules
below.

## Installation

```bash
npm install @dref/validator
```

## Quickstart

```typescript
import { validateInstance, type DomainModel } from '@dref/validator';

const customerModel: DomainModel = {
  name: 'Customer',
  authority: 'client',
  display: '{email}',
  properties: [
    {
      name: 'email',
      type: 'String',
      required: true,
      key: true,
      sensitivity: 'personal',
      rules: [{ type: 'email' }, { type: 'lowercase' }, { type: 'trimmed' }]
    },
    {
      name: 'age',
      type: 'Integer',
      rules: [
        { type: 'positiveInteger' },
        { type: 'greaterThanOrEqual', param: 18 },
        { type: 'lessThan', param: 150, severity: 'warn' }
      ]
    }
  ]
};

const input = { email: 'user@example.com', age: 24 };
const { isValid, errors, warnings } = validateInstance(input, customerModel);

if (!isValid) {
  console.error('Validation failed:', errors);
}
```

Set `severity: 'warn'` on any rule to demote its failures from `errors` (blocking) to `warnings`
(non-blocking, so `isValid` remains `true`).

Note on temporal strings: `validateInstance` checks that `Date`, `DateTime`, and `Time` values
are `Date` instances or strings in the format of `defaults.formats`, or in the ISO form
(`YYYY-MM-DD`, `HH:mm:ss`, `YYYY-MM-DDTHH:mm:ssZ`) without one; under `epoch` or `epochMillis`
they are whole numbers. Anything else in a string is a `format` error, so pass the domain's
formats when it declares any.

## Write validation (`validateWrite`)

`validateWrite` runs full instance validation and also rejects any property present in the payload
whose effective authority (its own `authority`, falling back to the model's, which defaults to
`'internal'`) does not match `writer`. Pass `previous`, the record as it is, for full-object
updates: `authority` and `immutable` are then checked on the properties that are added, removed, or
changed. Without it nothing tells what changes, and `immutable` is not checked. Pass
`requireUnowned = false` to skip `required` and `notNull` on properties owned by another authority:

```typescript
import { validateWrite, validateWriteOrThrow } from '@dref/validator';

const previous = { email: 'ada@example.com', age: 23 };
const res = validateWrite(
  { email: 'ada@example.com', age: 24 },
  customerModel,
  'client',
  undefined, // optional onInvalid callback
  undefined, // optional domain formats
  previous,  // optional previous instance (checks authority & immutable on what changes)
  true       // requireUnowned (default true)
);

validateWriteOrThrow({ email: 'ada@example.com' }, customerModel, 'client');
```

## Mapping foreign payloads

```typescript
import { mapInstance } from '@dref/validator';

// A mapping definition hangs off a model's `mapsFrom` array in the domain
// document (target model is the model that owns it — no mapsTo needed).
const mapping = {
  name: 'Stripe PaymentIntent',
  provider: 'Stripe',
  fields: [
    'id',
    'status',
    { from: 'order_id', to: 'orderId' },
    { from: 'amount', transform: [{ type: 'divide', param: 100 }] },
    { from: 'description', transform: ['trim', 'lowerCase'] }
  ]
};

// The mapper does not validate the payload — validate it against its
// own model document first, then map.
const { isValid, errors, instance } = mapInstance(stripePayload, mapping);

// `from` may also be an array of source fields: the transform chain starts
// from their present values (absent sources skipped), e.g. joining names:
//   { from: ['first_name', 'last_name'], to: 'fullName',
//     transform: [{ type: 'join', param: ' ' }] }
// Without a transform the target receives the array of present values as a list.

// `to` may lead into a value the model holds: { from: 'ship_city', to: 'shipTo.city' }
// creates `shipTo` when the payload has a city, and leaves its other properties as they are.

// Give the model and the formats of the domain the mapper writes into. Without them, 'shipTo.city'
// is the whole name of a property, and `formatDate` writes a DateTime in the ISO form.
mapInstance(stripePayload, mapping, { targetModel: orderModel, formats: domain.defaults?.formats });
```

## Domain validation

```typescript
import {
  validateDomain,
  locateErrors,
  shapeErrors,
  validateModel,
  resolveModels,
  validateMappingDefinition
} from '@dref/validator';

// validateDomain(document):       validates a whole Domain Document envelope and all models, and warns
//                                 about attributes that DRef does not have
// locateErrors(document):         the same errors, each with the position of the scope, model,
//                                 property, or mapping it is about, for a designer that shows it there
// shapeErrors(document):          only what is wrong with its shape: a text where a list belongs
// validateModel(model, formats?): validates a single model (after resolving default field types)
// resolveModels(domain):          expands defaults.fields and #Model references into concrete models
// validateMappingDefinition(m):   validates a standalone mapsFrom mapping definition
```

The specification lists every error (§5.6). Both `validateDomain` and `validateModel` report rules
that cannot run on their property (`unknownRule`, `ruleType`, `rulePattern`, `param`; §4.7), and
report on `mapsFrom.<mappingName>` a field mapping that targets a property not declared on its
containing model (`unknownMappingTarget`) or has a transform that cannot run (`unknownTransform`,
`param`). `validateDomain` also checks the rules a property gets from its field type or its
referenced key, and reports them on that property.

A document of a wrong shape, such as one whose `models` is not a list, has `shape` errors and no
others: `models[0].properties[1].rules`, "Expected a list, got string.". The other functions of this
package, such as `resolveModels` and `fromDocument`, take a valid document: check one that comes from
outside first.

An attribute that DRef does not have, such as a misspelled one, is ignored, and `validateDomain` says so
in `warnings`: `unknownAttribute` on `models[0].properties[1].requierd`. The document stays valid; the
JSON Schema (`https://dref.dev/schemas/v1/domain.json`) refuses it. `validateModel` and
`validateMappingDefinition` warn too.

### Messages in another language

`message` is in English. `wording` is what it says in any language: a code and its values. `messageText` writes it with
the texts of another language, and in English where there is none:

```ts
import { MESSAGES, messageText, validateDomain } from '@dref/validator';

const swedish: Record<string, string> = { 'required.key': 'Modellen {model} behöver minst en nyckel.' };
const [error] = validateDomain(domain).errors;
// { field: 'key', rule: 'required', message: "Entity model 'Order' must declare at least one key property.",
//   wording: { code: 'required.key', values: { model: 'Order' } } }
messageText(error.wording!, (code) => swedish[code]); // 'Modellen Order behöver minst en nyckel.'
```

`MESSAGES` has every code with its English text. A code is the rule, with a word after it where one rule has several
messages; a text for the rule alone (`required`) stands for each of them. The hints of `coherenceHints` have a `wording` too.

## DRef 1.1.0 helpers

- **Model classification (`classifyModel`)** — derives `'configuration' | 'event' | 'value' | 'entity'`
  from model structure alone:
  - `'configuration'`: declares a `count` range and either has no `key` or sets `count.max === 1`
    (a keyed model with `count: { max: 50000 }` stays an `'entity'`).
  - `'event'`: at least one property, every property is immutable, and at least one is `key: true`.
  - `'value'`: at least one property, every property is immutable, and no `key`.
  - `'entity'`: anything else (must declare at least one `key: true` property).

  `classifyModels(domain)` answers for every model of a document, and knows the rules that a field
  type brings.
- **Integer type & semantic property attributes** — `FieldType` includes `'Integer'` (whole
  numbers with no fractional part). Properties support `searchable`, `sensitivity`
  (`'public' | 'internal' | 'personal' | 'secret'`), `unit`, `deprecated`, and `relation` (for
  `#Model` references). Domain field types under `defaults.fields` can also set `description`,
  `searchable`, `sensitivity`, and `unit`, inherited by properties via `resolveModels`. Models
  support `display` and `deprecated`.
- **Relation defaults (`defaultRelationAs`)** — derives a default forward navigation name when
  `relation.as` is omitted by stripping a trailing key suffix (`defaultRelationAs('customerId')`
  → `'customer'`, `defaultRelationAs('tagIds')` → `'tags'`, or `null` when none applies).
- **Display labels (`formatDisplay`)** — formats a model's `display` property name or
  `{property}` template against an instance:
  ```ts
  import { formatDisplay } from '@dref/validator';

  formatDisplay('{firstName} {lastName}', { firstName: 'Ada', lastName: 'Lovelace' });
  // 'Ada Lovelace'
  ```
  Give a model in place of the text to format its own `display`.
- **TTL helpers (`isValidTtl`, `parseTtlSeconds`)** — validate and convert `ttl` expressions to
  seconds (`s`, `m`, `h`, `d`, `M = 30d`, `y = 365d`):
  ```ts
  import { isValidTtl, parseTtlSeconds } from '@dref/validator';

  isValidTtl('3M');       // true
  parseTtlSeconds('3M');  // 7776000
  ```
- **Compatibility diffing (`diffCompatibility`, `isDomainCompatible`)** — compares two
  `DomainDocument` objects and classifies every change as `'BREAKING'` or `'NON_BREAKING'`. A
  change in an extension is `'UNKNOWN'` until you judge it (see [Extensions](#extensions)):
  ```ts
  import { diffCompatibility, isDomainCompatible } from '@dref/validator';

  const changes = diffCompatibility(before, after);
  const compatible = isDomainCompatible(changes);
  ```

## A value inside a record (`@Model`)

```ts
import { formatDisplay, resolveModels, validateInstance, type DomainDocument } from '@dref/validator';

const shop: DomainDocument = {
  name: 'Shop',
  models: [
    {
      name: 'Address',
      properties: [
        { name: 'street', type: 'String', sensitivity: 'personal', rules: [{ type: 'immutable' }] },
        { name: 'city', type: 'String', required: true, rules: [{ type: 'immutable' }] }
      ]
    },
    {
      name: 'Order',
      display: 'Order {id} to {shipTo.city}',
      properties: [
        { name: 'id', type: 'String', required: true, key: true },
        { name: 'shipTo', type: '@Address', authority: 'client' },
        { name: 'stops', type: '@Address', list: true }
      ]
    }
  ]
};

const order = resolveModels(shop).find((m) => m.name === 'Order')!;

formatDisplay(order, { id: 'A7', shipTo: { city: 'Lund' } }); // 'Order A7 to Lund'
validateInstance({ id: 'A7', stops: [{ city: 'Lund' }, { city: 4 }] }, order).errors;
// [{ field: 'stops[1].city', rule: 'type', message: 'Expected a String, got number.', wording: … }]
```

A `#Customer` property holds the key of a customer. An `@Address` property holds an address itself,
or a list of them. The model it names is a value: it has no `key`, and all its properties are
`immutable`. A value may hold other values, but none that leads back to itself.

The property that holds a value says what concerns the record: who may write it (`authority`) and
whether it is stored (`ephemeral`). A value is written whole and stored whole, so its model says
neither. The model says what concerns the data: types, rules, and `sensitivity`.
`effectiveSensitivity(property)` gives the highest sensitivity of what a property holds, all the way
down: `shipTo` is `'personal'` because of the street in it.

With every value replaced by its properties, a model may come to 1,000 properties; one that is larger
is an `embeddedValueTooLarge` error.

## What is never stored (`ephemeral`)

```ts
import { durableModel, validateInstance, type DomainModel } from '@dref/validator';

const run: DomainModel = {
  name: 'Run',
  properties: [
    { name: 'id', type: 'String', required: true, key: true },
    { name: 'distance', type: 'Number' },
    { name: 'speed', type: 'Number', required: true, ephemeral: true }
  ]
};

validateInstance({ id: 'r1', distance: 40, speed: 3.5 }, run).isValid;           // true: the live record
validateInstance({ id: 'r1', distance: 40 }, durableModel(run)).isValid;         // true: the stored one
```

`ephemeral: true` marks a property, or a whole model, that lives in memory or on the wire only. A
property that says nothing follows its model. `durableModel(model)` gives the model without its
ephemeral properties: a stored record is checked against it, and the live record against the model
itself. What is stored needs its key, so an ephemeral key is an `ephemeralKey` error unless its
whole model is ephemeral.

## Extensions

```ts
import { diffCompatibility, isDomainCompatible } from '@dref/validator';

const changes = diffCompatibility(before, after, {
  'acme.storage': (was, is) => (was?.table === is?.table ? 'NON_BREAKING' : 'BREAKING')
});
isDomainCompatible(changes); // false while a change is 'BREAKING' or 'UNKNOWN'
```

An `extensions` object on the domain, a model, or a property holds what a host keeps there for its
own use, under a key that names its owner: `{ 'acme.storage': { table: 'orders' } }`. DRef carries
it as it is, and checks only that each key has this form and each value is an object
(`extensionFormat`). A block that changes is an `extensionChanged` change with the severity
`'UNKNOWN'`, because DRef cannot tell what it means. The third argument of `diffCompatibility` gives
a function for each key you know: it receives the block before and after, and answers `'BREAKING'`
or `'NON_BREAKING'`.

## An example record

```ts
import { exampleInstance, resolveModels, validateInstance } from '@dref/validator';

const record = exampleInstance(domain, 'Customer');
// { id: 'cus_abcdef', email: 'ana@example.com', status: 'active', ... }

const model = resolveModels(domain).find((m) => m.name === 'Customer')!;
validateInstance(record, model, undefined, domain.defaults?.formats).isValid; // true
```

`exampleInstance` makes one value per property from its type, its field type's rules and its own,
and the domain's formats: bounds, lengths, prefixes, enums, lists with their range, a `#Model`
reference as an example of that model's key, an `@Model` property as an example of that value, and a
text for most `pattern` rules. The same domain gives the same record every time, which makes it
usable in documents and tests. It is a starting point: a pattern with a lookaround or a
back-reference, or rules that contradict each other, leave a value that `validateInstance` reports,
so check the record before relying on it. A record of more than 10,000 values is refused with an
error.

## Coherence hints

```ts
import { coherenceHints, applyFieldType, fromDocument, toDocument } from '@dref/validator';

const hints = coherenceHints(domain);
// [{ model: 'Supplier', property: 'email', rule: 'sameNameRules',
//    message: "'email' has no rules here; in Customer it is checked (email, lowercase).", wording: …,
//    others: [{ model: 'Customer', property: 'email' }],
//    fieldType: { name: 'email', definition: { type: 'String', rules: [...] }, members: [...] } }]

const settled = toDocument(applyFieldType(fromDocument(domain), hints[0].fieldType!));
```

`coherenceHints` reads the whole domain and reports what a reader of it would notice, which no
model shows on its own:

| Rule | Reported on a property when |
| --- | --- |
| `sameNameType` | a property of the same name has another type (or is a list) in another model |
| `sameNameRules` | it has no rules, and a property of the same name and type is checked in another model |
| `repeatedRules` | its own rules (a `pattern`, an `enum`, or two rules and more) are written on other properties too |
| `namedFieldType` | the domain has a field type of the property's own name and base type, and the property is plain or writes out the same rules by hand |

Types are compared after field types and `#Model` references are resolved, so a reference agrees
with the key it refers to. Two models' keys are never compared with each other. A hint is not a
validation issue: `validateDomain` does not report it. `fieldType` is what would make the
properties one definition, when their types agree: a field type to make (`definition`), one the
domain already declares, or a `#Model` reference; `applyFieldType` follows it on a draft.

## Field types to start from

```ts
import { STARTER_FIELD_TYPES } from '@dref/validator';

const currency = STARTER_FIELD_TYPES.find((s) => s.name === 'currencyCode')!;
// { name: 'currencyCode', description: 'A currency as three capital letters (ISO 4217): EUR, SEK.',
//   definition: { type: 'String', rules: [{ type: 'pattern', param: '^[A-Z]{3}$' }] } }
domain.defaults = { ...domain.defaults, fields: { ...domain.defaults?.fields, [currency.name]: currency.definition } };
```

`STARTER_FIELD_TYPES` are the values most domains define again, each written the way its standard
writes it: `email`, `url`, `uuid`, `countryCode` (ISO 3166-1), `currencyCode` (ISO 4217),
`languageCode` (BCP-47), `amountMinor` (money in its currency's smallest unit, a whole number
from zero), `percentage` (0 to 100), `phoneNumber` (E.164), `slug`, `nonEmptyText`. They are a
starting point, not part of the specification: a domain copies the ones it needs into
`defaults.fields` and owns them from then on.

## Domains to start from

```ts
import { SAMPLE_DOMAINS, applySample, fromDocument, toDocument } from '@dref/validator';

const shop = SAMPLE_DOMAINS.find((s) => s.id === 'shop')!;   // also 'bookings' and 'support'
shop.document;                                              // a whole, valid DomainDocument
const mine = toDocument(applySample(fromDocument(myEmptyDomain), shop));
```

`SAMPLE_DOMAINS` are three small, whole domains, each valid, each with an example record that
passes for every model, and none with a coherence hint: they show how a domain agrees with
itself. `applySample` starts a draft from one: the sample's models, its scopes beside the draft's
own, its field types where the draft has none of that name; the draft keeps its name, version,
description, and formats.

## What a rule asks

```ts
import { RULE_CATALOG, describeRule } from '@dref/validator';

RULE_CATALOG.minLength;            // { name: 'Minimum Length', description: 'Requires text to be at least {value} characters.',
                                   //   targetType: 'STRING', parameterType: 'NUMBER' }
describeRule('minLength', 12);     // 'Requires text to be at least 12 characters.'
describeRule('range', { min: 2 }); // 'Restricts the number of items in a list to the range 2 or more.'
```

`RULE_CATALOG` holds every rule's name and sentence, in the words of regl's catalog, with the values
it targets and the parameter it takes, and DRef's marker `immutable`. `describeRule` puts a rule's parameter in its sentence (a list as its items,
a range as its bounds, `$field` as the value of that field; "…" while there is none).

## Coming from 0.3.1

Some rules judged a text differently from the Java validator. They now answer as it does
([specification](../dref-spec/SPECIFICATION.md), §4.1):

- **Refused now**: a day that does not exist (`2026-02-30`) and a blank in place of the `T`, for `isoDate`,
  `isoDateTime`, `after` and `before`; numbers out of range (`99:99:99`), for `isoTime` and `dateFormat`; an address
  with a blank, a quote or a brace in it, for `url`; an instant after the year 3000, for `epoch` and `epochMillis`.
- **Accepted now**: an offset in hours alone (`+01`), for `isoDateTime`; any port, for `url`; a no-break space at an
  end or alone, for `trimmed` and `notEmpty`.
- **`after` and `before`** read ISO dates and times only, not `January 5, 2026`, and a time without an offset is in UTC,
  where it was in the time zone of the browser.

## Coming from 0.2

The functions of 0.2 are all there. These answers are different:

- **`notNull` refuses an absent property**, not only `null`. A client that sends part of a record now
  gets this error for what it leaves out.
- **Lists**: `null` in a list is a `type` error, and so is `""` given for a list. `unique` refuses
  `[1, 1.0]`, since numbers are equal by their value.
- **The rules of a property with a dot in its name** are checked. They were not.
- **A wrong document has more errors**: a shape such as `rules: 'email'` or `severity: 'warning'`
  (`shape`), an empty `enum`, a `minLength` of `2.5`, a transform without its parameter. The marker
  `text` takes no parameter: `{ type: 'text', param: 'en' }` was let through, and is now a `param` error.
- **`validateDomain`** names a property alone, `id`, in the errors of its rules (`ruleType`, `unknownRule`,
  `rulePattern`). For a property whose type is a field type or a reference it said `Customer.id`.
  `locateErrors` tells which model an error is about.
- **Fewer errors for one mistake**: `1.5` in an `Integer` has its `type` error only, not those of the property's
  rules too, and a rule whose parameter comes from the record (`$field`) is left out when that value has the wrong type.
- **Names**: `duplicateField` is now `duplicateFrom`, and the second scope of a name is at
  `scopes[<name>]`, where it was at `scopes`.
- **`effectiveSensitivity`** of a word that DRef does not have is `'secret'`.
- **Types**: a `CompatibilityChange` can have the severity `'UNKNOWN'`, for a change in an extension,
  and has no `model` when it is about the domain.

## Rule / Transformation Catalog Keep-in-Sync

Every rule (type, parameter type, or name change) inherited from the Regl specification must be
reflected in `src/types.ts` (rule unions), `src/rules.ts` (what it checks), and `src/catalog.ts` (its
name, sentence, target, and parameter; `test/catalog.test.mjs` compares them with regl's file when
regl is checked out beside dref), with test coverage in `test/validator.test.mjs`. The `severity` field (`'error' | 'warn'`)
mirrors `DrefRule.severity`, `domain.schema.json`, and the `errors` vs `warnings` split in
validation results.

Every transformation in `dref-spec/transformations-catalog.json` must be reflected in
`src/types.ts` (`TransformType` union) and `src/mapper.ts`, with test coverage in
`test/mapper.test.mjs`.

`test/conformance.test.mjs` runs the cases of [`dref-spec/conformance`](../dref-spec/conformance),
which every implementation of DRef answers the same way.

## Build & Test

```bash
npm run build   # tsc -> dist/
npm test        # node --test test/*.test.mjs
```

## Publishing

`@dref/validator` is published publicly on npm (`files`, `prepack`, `publishConfig`). Bump
`version` in `package.json` once `dref-spec` holds the matching change set, then publish
from `dref-ts`:

```bash
npm publish
```

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
