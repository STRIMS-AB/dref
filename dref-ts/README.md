# dref-validator

TypeScript reference implementation of the DRef domain-modeling and validation specification
(package name **`@dref/validator`** — **not yet published on npm; build from source**).
Lightweight, zero-dependency, built for frontend forms, input validation, and Node services. It
includes validation, mapping, domain-document composition helpers, compatibility diffing, sample
domains, and coherence hints.

The canonical DRef specification, domain schema, transformation catalog, and example domain
documents live in [`dref-spec`](../dref-spec). The canonical validation rule catalog lives in
[regl](https://regl.dev). This library mirrors those catalogs in code; see the keep-in-sync rules
below.

## Installation

`@dref/validator` is not yet published on npm. Clone the repository and build from source:

```bash
git clone https://github.com/STRIMS-AB/dref.git
cd dref/dref-ts
npm install
npm run build
```

Then reference the built directory locally (for example `"@dref/validator": "file:../dref/dref-ts"`).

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
are strings or `Date` instances (or whole numbers when `defaults.formats` uses `epoch` or
`epochMillis`). It does not perform lexical format checks on temporal strings unless explicit
temporal rules (such as `isoDate` or `dateFormat`) are attached.

## Write validation (`validateWrite`)

`validateWrite` runs full instance validation and also rejects any property present in the payload
whose effective authority (its own `authority`, falling back to the model's, which defaults to
`'internal'`) does not match `writer`. Pass `previous` for full-object updates so `authority` and
`immutable` are checked only on added, removed, or changed properties, and pass `requireUnowned =
false` to skip `required` checks on fields owned by another authority:

```typescript
import { validateWrite, validateWriteOrThrow } from '@dref/validator';

const res = validateWrite(
  { email: 'ada@example.com', age: 24 },
  customerModel,
  'client',
  undefined, // optional onInvalid callback
  undefined, // optional domain formats
  previous,  // optional previous instance (checks authority & immutable only on changed fields)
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
```

## Domain validation

```typescript
import {
  validateDomain,
  validateModel,
  resolveModels,
  validateMappingDefinition
} from '@dref/validator';

// validateDomain(document):       validates a whole Domain Document envelope and all models
// validateModel(model, formats?): validates a single model (after resolving default field types)
// resolveModels(domain):          expands defaults.fields and #Model references into concrete models
// validateMappingDefinition(m):   validates a standalone mapsFrom mapping definition
```

Both `validateDomain` and `validateModel` report rules that cannot run on their property
(`unknownRule`, `ruleType`, `rulePattern`; specification §4.7), and report `unknownMappingTarget`
(on `mapsFrom.<mappingName>`) when a `mapsFrom` field mapping targets a property not declared on
its containing model. `validateDomain` also checks the rules a property gets from its field type
or its referenced key against its expanded type, reporting those as `Model.property`.

## DRef 1.1.0 helpers

- **Model classification (`classifyModel`)** — derives `'configuration' | 'event' | 'value' | 'entity'`
  from model structure alone:
  - `'configuration'`: declares a `count` range and either has no `key` or sets `count.max === 1`
    (a keyed model with `count: { max: 50000 }` stays an `'entity'`).
  - `'event'`: at least one property, every property is immutable, and at least one is `key: true`.
  - `'value'`: at least one property, every property is immutable, and no `key`.
  - `'entity'`: anything else (must declare at least one `key: true` property).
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
- **TTL helpers (`isValidTtl`, `parseTtlSeconds`)** — validate and convert `ttl` expressions to
  seconds (`s`, `m`, `h`, `d`, `M = 30d`, `y = 365d`):
  ```ts
  import { isValidTtl, parseTtlSeconds } from '@dref/validator';

  isValidTtl('3M');       // true
  parseTtlSeconds('3M');  // 7776000
  ```
- **Compatibility diffing (`diffCompatibility`, `isDomainCompatible`)** — compares two
  `DomainDocument` objects and classifies every change as `'BREAKING'` or `'NON_BREAKING'`:
  ```ts
  import { diffCompatibility, isDomainCompatible } from '@dref/validator';

  const changes = diffCompatibility(before, after);
  const compatible = isDomainCompatible(changes);
  ```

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
reference as an example of that model's key, and a text for most `pattern` rules. The same domain
gives the same record every time, which makes it usable in documents and tests. It is a starting
point: a pattern with a lookaround or a back-reference, or rules that contradict each other, leave
a value that `validateInstance` reports, so check the record before relying on it.

## Coherence hints

```ts
import { coherenceHints, applyFieldType, fromDocument, toDocument } from '@dref/validator';

const hints = coherenceHints(domain);
// [{ model: 'Supplier', property: 'email', rule: 'sameNameRules',
//    message: "'email' has no rules here; in Customer it is checked (email, lowercase).",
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

RULE_CATALOG.minLength;            // { name: 'Minimum Length', description: 'Requires text to be at least {value} characters.' }
describeRule('minLength', 12);     // 'Requires text to be at least 12 characters.'
describeRule('range', { min: 2 }); // 'Restricts the number of items in a list to the range 2 or more.'
```

`RULE_CATALOG` holds every rule's name and sentence, in the words of regl's catalog, and DRef's
marker `immutable`. `describeRule` puts a rule's parameter in its sentence (a list as its items,
a range as its bounds, `$field` as the value of that field; "…" while there is none).

## Rule / Transformation Catalog Keep-in-Sync

Every rule (type, parameter type, or name change) inherited from the Regl specification must be
reflected in `src/types.ts` (rule unions), `src/validator.ts`, and `src/catalog.ts` (its name and
sentence; `test/catalog.test.mjs` compares them with regl's file when regl is checked out beside
dref), with test coverage in `test/validator.test.mjs`. The `severity` field (`'error' | 'warn'`)
mirrors `DrefRule.severity`, `domain.schema.json`, and the `errors` vs `warnings` split in
validation results.

Every transformation in `dref-spec/transformations-catalog.json` must be reflected in
`src/types.ts` (`TransformType` union) and `src/mapper.ts`, with test coverage in
`test/mapper.test.mjs`.

## Build & Test

```bash
npm run build   # tsc -> dist/
npm test        # node --test test/*.test.mjs
```

## Publishing

`@dref/validator` is configured for public npm publishing (`files`, `prepack`, `publishConfig`),
though not yet published. Bump `version` in `package.json` once `dref-spec` holds the matching
change set, then publish from `dref-ts`:

```bash
npm publish
```

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
