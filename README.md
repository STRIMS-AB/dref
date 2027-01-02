# DRef

DRef (Domain Reference) is an open specification for declaring a domain: its models, the
rules their properties must follow, and the mappings that turn another system's data into
those models. One document says it once; a validator checks any data against it, in Java
or in TypeScript.

Documentation: **[dref.dev](https://dref.dev)**

## In this repository

| Folder | What | Published as |
| --- | --- | --- |
| [`dref-spec`](dref-spec) | The specification: its text, the schema of a domain document, the transformation catalog, example domain documents, and the shared cases every implementation has to pass. The source of truth | shown at dref.dev |
| [`dref-java`](dref-java) | The Java validator and mapper | `dev.dref:dref-validator` on Maven Central |
| [`dref-ts`](dref-ts) | The TypeScript validator, mapper, composer, and compatibility helpers | `@dref/validator` on npm |
| [`dref-react`](dref-react) | React components to compose and edit a domain document | `@dref/react` on npm |

The specification comes first: a rule or a transformation is added to `dref-spec`,
then to each implementation, in the same change.
[CONTRIBUTING.md](CONTRIBUTING.md) lists what must stay in step.

## Built on regl

A DRef rule is a [regl](https://regl.dev) rule: DRef adds the domain around it (models,
scopes, mappings), regl defines the rules. `dref-java` depends on `dev.regl:regl-java` and
validates with it. `dref-ts` has no dependency: it evaluates the same rules itself, from
the same catalog.

## Build and test

```bash
(cd dref-java && mvn test)
(cd dref-ts && npm install && npm run build && npm test)
(cd dref-react && npm install && npm run build && npm test)
(cd dref-spec && npm install && npm run validate)
```

`dref-react` uses the built `dref-ts`, and `dref-spec` validates its example documents
with it: build `dref-ts` first.

## Releasing

One version for all: `dev.dref:dref-validator` on Maven Central (through the Sonatype Central Portal),
`@dref/validator` and `@dref/react` on npm. The specification has a version of its own. What is published
cannot be taken back, only followed by a next version.

A tag publishes everything: `.github/workflows/publish.yml` checks that all versions are the one of the tag, runs the
whole CI on the tagged commit, and then publishes the two npm packages and the Maven one.

**Once**:

- *Maven Central*: the namespace `dev.dref` is verified in the [Central Portal](https://central.sonatype.com/) with a
  TXT record on `dref.dev`, and the repository has the secrets `CENTRAL_TOKEN_USER`, `CENTRAL_TOKEN_PASSWORD` (a user
  token of the Portal), `MAVEN_GPG_PRIVATE_KEY` and `MAVEN_GPG_PASSPHRASE` (the signing key).
- *npm*: both packages have this workflow as their
  [trusted publisher](https://docs.npmjs.com/trusted-publishers), so no npm token is kept anywhere. An owner of the
  packages runs this with npm 11.15 or later, and confirms with the second factor:

  ```bash
  npm trust github @dref/validator --repo STRIMS-AB/dref --file publish.yml --allow-publish
  npm trust github @dref/react --repo STRIMS-AB/dref --file publish.yml --allow-publish
  ```

  npm drops a trusted publisher that has not published within 2 days: do this right before a release.
  `npm trust list @dref/validator` shows what is set.

**For every version**:

1. **Set the version** in `dref-java/pom.xml`, in the `package.json` and `package-lock.json` of `dref-ts`,
   `dref-react` and `dref-spec`, and in the install lines of `dref-java/README.md`. `node scripts/check-versions.mjs`
   says which one was forgotten. The version of the specification is in `dref-spec/SPECIFICATION.md`,
   `specification.json` and `README.md`. `dev.regl:regl-java` has to be on Maven Central in the version
   `dref-java/pom.xml` names.
2. **Push `main`**, and wait until its CI run is green.
3. **Push the tag**, with the version in place of `X.Y.Z`. All three packages are then public without another question.

   ```bash
   git tag vX.Y.Z && git push origin vX.Y.Z
   ```

   When the run stops halfway, mend the cause and choose "Re-run failed jobs" on it: what is published already is left
   as it is. A mistake in the code itself needs a next version.
4. **dref.dev** last: its build takes the specification and the packages from this repository.

Do not run `npm publish` in `dref-react`: its `package.json` asks for the validator in the folder next to it.
`scripts/pack-npm.mjs` packs it with the published version instead, and the workflow publishes that file.

See [CONTRIBUTING.md](CONTRIBUTING.md) to work on DRef and [SECURITY.md](SECURITY.md) to
report a vulnerability.

## License

Apache-2.0 © 2026 [STRIMS AB](https://strims.com). See [LICENSE](LICENSE) and [NOTICE](NOTICE).
