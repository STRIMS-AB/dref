# DRef React domain composer

React components for composing and editing DRef domain documents, published on npm as
**`@dref/react`**.

## Installation

```sh
npm install @dref/react react react-dom
```

## Build from source

`@dref/react` depends on `@dref/validator` (`../dref-ts`). Build `dref-ts` first, then build
`dref-react`:

```sh
(cd ../dref-ts && npm install && npm run build)
npm install
npm run build
```

## Try the workspace

```sh
npm install
npm run play
```

Open the **Local** URL Vite prints (starts at `http://127.0.0.1:8400/`; an occupied port is skipped). Stop an older playground server with Ctrl+C before restarting. The playground imports the local source, React, and validator; it does not use a CDN. Source edits update automatically.

The preview is one dashboard workspace with light/dark, mapping-only, and read-only controls:

- Search the explorer for a scope or model. Use a scope's chevron to collapse its models.
- Drag a scope's six-dot handle to reorder it, or focus the handle and press Up / Down. The order is saved in the domain document; model membership remains unchanged.
- Select a scope to edit its description or browse its models.
- Select a model to work in **Fields**, **Mappings**, **Try**, or **Settings**. Field ordering is also available.
- In model **Settings**, edit `display` (a property name or a template such as `{name}, {address.city}`), `deprecated`, and `ephemeral`.
- In a property's details (and on domain field types under domain settings), configure DRef 1.1.0 semantic metadata: `searchable` (default / yes / no), `sensitivity` (`public`, `internal`, `personal`, `secret`), `unit`, and `deprecated` (property only).
- In a property's details, set `authority` (who may set the value) and `ephemeral` (never stored): as the model says, or a choice of its own.
- Set a field's type to a **model reference** (`#Model`) to link it to another model's key — a cross-model relationship. The composer offers the domain's models as `#Model` options, lets you set optional `relation` metadata (forward/inverse names and descriptions), and validates that the referenced model is declared.
- Set a field's type to a **value model** (`@Model`) to hold the value itself, for example an `@Address` or an amount of `@Money`. The composer offers the domain's other models that are values: a value has no key, and all its properties are immutable. The target of a mapping can then be a property inside it, such as `address.city`.
- On any rule, toggle **warn** to set `severity: "warn"` so failures report as non-blocking warnings instead of blocking errors.
- Use **Try validation** to load mapping errors; the status button opens the relevant view.
- Open **JSON** to inspect the result. The preview's Save button only marks the local state saved.

## Dashboard integration

```tsx
<DomainComposer
  initial={domain}
  height="100%"
  onChange={(draft, document) => updatePreview(document)}
  onSave={(document) => api.saveDomain(document)}
/>
```

Give the surrounding dashboard panel a definite height when using `height="100%"`. The explorer and workspace scroll independently. Narrow layouts respond to the component's container width.

`mode="mappings"` makes models and scopes fixed: the explorer selects models, the workspace edits incoming mappings, and the JSON tab becomes an export-only preview. `editable={false}` renders a printable document view.

`showFormats={false}` leaves the default formats (date, time, date-time) out of the domain settings, for a host that fixes them for every domain; the document keeps the ones it was given.

`extraTypes` names the types a host gives every domain on top of the builtins: `extraTypes={[{ name: 'File', description: 'A file, by its key.' }]}`. Each is a name the host's own programs read for what it means, checked as a `String` unless its `type` names another builtin. They are offered where a type is chosen, in a group named by the label `extraTypes`, a field type can build on one, and the document is checked with them known; it declares nothing for them under `defaults.fields`, and a field type of the domain cannot take one's name. Pass a constant list.

The composer offers an attribute where the specification allows it. The property that holds a value says who may set it and whether it is stored, so the fields of a value model have no `authority` and no `ephemeral`, and neither has the model once a property holds it. A key can be ephemeral only when its model is, and a property that holds a value cannot be a key. What a document says all the same is shown with its error, so that it can be taken away. `extensions` have no editor: the composer keeps them as they are.

Each model has a **Try** view: an example record that follows the model's types and rules, which the reader changes to see what the model refuses, field by field. It changes nothing in the domain, and a read-only document shows it too. The record is checked in the browser with `validateInstance`; a host whose server adds checks of its own should say so near the composer.

The designer shows **hints** where the models disagree or repeat each other: a property of the same name with another type in another model, a property that is checked in one model and has no rules in another, the same rules written on several properties. A hint is not an issue: the domain stays valid and can be saved. Where one definition would settle it, the hint offers it with one click: a new field type, an existing one, or a `#Model` reference. The domain settings list every hint. Two models' keys are never compared with each other. `showHints={false}` turns the hints off.

Renaming a model renames it in the properties that refer to it or hold it. Renaming a scope or a field type does the same where it is used.

Every choice says what it means where it is made. The rule picker lists each rule with its sentence (`minLength — Requires text to be at least … characters.`), a rule on a property shows it with its value in place on hover, focus or a long touch, a type says what it holds (a field type what it comes down to, a reference the model it points to), and a model's or a property's authority says who it is under the choice. The rules' sentences are regl's catalogue's, through `RULE_CATALOG` of `@dref/validator`; a host gives its own words for a rule with a label named `rule.<code>` (`labels={{ 'rule.email': 'An e-mail address.' }}`), where `{value}` stands for the rule's parameter.

The domain settings offer **ready-made field types** beside "New field type": an e-mail address, a URL, a UUID, a country, a currency, a language, an amount of money in minor units, a percentage, a phone number, a slug, a non-empty text. Each is listed with what it holds, is added as it is and can be changed afterwards; one the domain already has is not offered. A property named like a field type of the domain and still plain is then told so by a hint. The list is `STARTER_FIELD_TYPES` of `@dref/validator`; a host gives its own words for one with a label named `starter.<name>`.

A domain without models offers **samples** at the top of its settings: an online shop, bookings, a support desk. One click fills the domain with a small, whole one (scopes, field types, references, enums, lists, dates, the three authorities) to change into the host's own; the domain keeps its name, description, formats, scopes and the field types it already has, and one undo takes the sample away. The samples are `SAMPLE_DOMAINS` of `@dref/validator`; `showSamples={false}` turns the offer off, and a label named `sample.<id>` gives a host's own words for one.

### Languages

The composer's texts are labels. `labels` replaces some of them, and `registerLocale` adds a language for the `locale` prop. A label that a language leaves out reads in English.
```tsx
import { DomainComposer, registerLocale } from '@dref/react';

registerLocale('sv', { required: 'Krävs', ephemeral: 'Lagras aldrig' });

<DomainComposer locale="sv" labels={{ save: 'Publicera' }} />
```

Errors, warnings and hints are translated by their code, with a label named `message.<code>`. The code is the rule
(`message.unknownScope`), with a word after it where one rule has several messages (`message.required.key`).
`MESSAGES` of `@dref/validator` lists every code with its English text and the values it has, as `{name}`. A label
named by the rule alone (`message.required`) stands for each of its messages without one of their own, and a message
without either is in English. Words inside a message, such as the kind of value that was found, have codes too
(`message.kind.string`). What a host's own `validate` reports, and why JSON or a regular expression cannot be read, is
shown as it comes.

```tsx
registerLocale('sv', {
  'message.required.key': 'Modellen {model} behöver minst en nyckel.',
  'message.type.string': 'En text väntades, men här står: {got}.',
  'message.kind.number': 'ett tal',
});
```

0.3 has new labels. A set of your own typed as `ComposerLabels` misses them: type it as `Partial<ComposerLabels>`.

### Theme tokens

The scoped stylesheet consumes the dashboard's `--bg-surface`, `--bg-sidebar`, `--bg-surface-subtle` / `--bg-surface-elevated`, `--bg-input`, `--border`, `--text-primary`, `--text-secondary`, `--text-muted`, `--accent` / `--brand`, `--font-sans`, `--font-mono`, and radius tokens. Status colors support `--status-healthy`, `--status-warning`, and `--status-danger`. Set `--text-on-accent` for bright accent buttons in dark themes. All have standalone fallbacks and can be overridden through `--dc-*` tokens.

## Verification

```sh
npm run build
npm test
npx playwright install chromium # first browser test run only
npm run test:browser
```

Browser tests cover local startup, scope drag/keyboard ordering, saved order and membership, explorer search, tabs and editing, field/mapping ordering, validation navigation, save state, read-only boundaries, narrow layouts, values from their model to a mapping and a record, the three answers of `ephemeral`, and the removal of what the specification refuses.

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
