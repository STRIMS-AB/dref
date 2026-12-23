# Shared cases

Each file of this folder holds cases: a domain document, a question about it, and the answer the
[specification](../SPECIFICATION.md) asks for. An implementation runs all of them in its tests. A case it does not
understand is a failure, never one to skip.

```json
{
  "about": "What the cases of this file are about.",
  "domains": {
    "runs": { "name": "Runs", "models": [] }
  },
  "cases": [
    {
      "name": "required holds for the live record",
      "ask": "validateInstance",
      "domain": "runs",
      "model": "RunSession",
      "data": { "runId": "run_7" },
      "expect": { "errors": [{ "field": "playerPosition", "rule": "required" }] }
    }
  ]
}
```

`domain` is a domain document, or the name of one that several cases share under `domains`. Every question is about the
whole document: its field types, its formats and its other models count.

## The questions

| `ask` | What else the case gives | `expect` |
| :--- | :--- | :--- |
| `validateDomain` (§5.6) | | the errors of the document |
| `validateInstance` (§5.3) | `model`, `data`; with `"stored": true` the record is checked against the durable model (§3.3) | the errors and warnings of the record |
| `validateWrite` (§5.3) | `model`, `data`, `writer` (`null` for none); maybe `previous` and `requireUnowned` | the errors and warnings of the write |
| `compatibility` (§5.4) | `after`, the later version of `domain`; maybe `judges` | `compatible` and the `changes` |
| `mapping` (§6) | `model`, `mapping` (its name), `data` (the payload); with `"withoutModel": true` the mapper is given neither the model nor the formats (§6.3) | the record the mapping makes |
| `display` (§2.6) | `model`, `data` | the label, or `null` |
| `effectiveSensitivity` (§3.2) | `model` | the sensitivity of each property, by its name |
| `durable` (§3.3) | `model` | the names of the properties of the durable model |
| `classification` (§2.2) | | what each model is, by its name |

`data` is an object, except in a few cases that give `validateInstance` or `validateWrite` a list, a text or `null` in
place of a record.

## Comparing the answers

- **Errors and warnings** — each has a `field` and a `rule`. The message is up to the implementation. The order has no
  meaning, but the number has: the same error twice is expected twice. Without `warnings`, no warning is expected.
- **Changes** — each has a `severity` and a `code`, and the `model`, `property` and `extension` it is about, if any.
  The order has no meaning.
- **Values** are compared as in §4.8 of the specification. In the record a mapping makes, a property that is `null` and
  one that is absent are the same.
- **`"mayRefuse": true`** — an implementation may refuse the document with an exception instead (§5.6).
- What a function is given stays as it was. A runner should check that too.
- Every case takes a few milliseconds. A runner should stop one that takes seconds, and count it as a failure.

## Two short forms

A **chain** stands for a document that is too large to write out:

```json
{ "chain": { "length": 3, "times": 2, "width": 1 } }
```

is the domain with the models `V1`, `V2` and `V3`. Each holds the next one `times` times, in the properties `p1`, `p2`
and so on. The last one has `width` properties of the type `Number`, with the same names. Every property is `immutable`:

```json
{
  "name": "Chain",
  "models": [
    { "name": "V1", "properties": [
      { "name": "p1", "type": "@V2", "rules": [{ "type": "immutable" }] },
      { "name": "p2", "type": "@V2", "rules": [{ "type": "immutable" }] }
    ] },
    { "name": "V2", "properties": [
      { "name": "p1", "type": "@V3", "rules": [{ "type": "immutable" }] },
      { "name": "p2", "type": "@V3", "rules": [{ "type": "immutable" }] }
    ] },
    { "name": "V3", "properties": [{ "name": "p1", "type": "Number", "rules": [{ "type": "immutable" }] }] }
  ]
}
```

**`judges`** stands for the functions a caller gives to a comparison (§5.4), by the key of the extension:

- `{ "same": "table" }` answers `NON_BREAKING` when `table` is equal in the block before and after, and otherwise
  `BREAKING`. A block that is missing has no `table`.
- `{ "answer": "MAYBE" }` always gives this answer.

## What no case asks

- The `custom` transform and Regl's custom rules, which need code.
- A payload that is no object (§6.3): the answer to a `mapping` is a record, and here there is none.
- Whether a text is a date in the format of the domain: the Java implementation checks it, the TypeScript one does not
  (§5.3).
- The values that Regl's two engines judge differently, and regular expressions that only one of them reads (§4.1, §4.7).

## Adding a case

A case follows from a sentence of the specification. If there is none, write the sentence first. Then run
`npm run validate` in `dref-spec`: it checks the form of every case, and that every error, change and transform of the
specification has one.
