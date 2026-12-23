# dref-spec

The DRef specification, and the source of truth for everything else in this repository.

DRef (Domain Reference) is an open specification for declaring a domain: its models, the
rules their properties follow, and the mappings from other systems' data. The
implementations (`dref-java`, `dref-ts`, `dref-react`) follow what is written here, and
[dref.dev](https://dref.dev) shows these same files.

| File | What |
| --- | --- |
| [`SPECIFICATION.md`](SPECIFICATION.md) | the specification, to read (version `1.2.0-draft`) |
| `specification.json` | the same in one JSON file, for tools |
| `domain.schema.json` | the JSON Schema every domain document follows, published as `https://dref.dev/schemas/v1/domain.json` |
| `transformations-catalog.json` | the transformations a mapping can apply |
| [`conformance/`](conformance/README.md) | the shared cases, which every implementation runs in its tests |
| `domains/` | example domain documents: billing, commerce, identity, inventory |
| `scripts/` | the scripts that check these files |

Validation rules are [regl](https://regl.dev)'s: the specification refers to regl's
catalog and does not copy it.

## Checking these files

```bash
(cd ../dref-ts && npm install && npm run build)
npm install
npm run validate
```

- `scripts/validate.mjs` checks every document of `domains/` against `domain.schema.json` and
  with the TypeScript validator, `@dref/validator` (`../dref-ts`).
- `scripts/check-spec.mjs` checks that `SPECIFICATION.md` and the JSON files list the same
  attributes, errors, changes and transforms.
- `scripts/check-cases.mjs` checks the form of the shared cases, and that the specification
  is covered by them. It does not run them: each implementation does.

## Changing the specification

A change here comes with its shared cases and with the change to each implementation:
[CONTRIBUTING.md](../CONTRIBUTING.md) lists what must stay in step.

## License

Apache-2.0 © 2026 [STRIMS AB](https://strims.com). See [LICENSE](LICENSE) and [NOTICE](NOTICE).
