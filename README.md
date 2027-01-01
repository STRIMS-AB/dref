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

**Once**: the namespace `dev.dref` is verified in the [Central Portal](https://central.sonatype.com/) with a TXT
record on `dref.dev`, and the repository has the secrets `CENTRAL_TOKEN_USER`, `CENTRAL_TOKEN_PASSWORD` (a user token
of the Portal), `MAVEN_GPG_PRIVATE_KEY` and `MAVEN_GPG_PASSPHRASE` (the signing key).

1. **Set the version** in `dref-java/pom.xml`, in the `package.json` and `package-lock.json` of `dref-ts`,
   `dref-react` and `dref-spec`, and in the install lines of `dref-java/README.md`. The version of the specification
   is in `dref-spec/SPECIFICATION.md`, `specification.json` and `README.md`. `dev.regl:regl-java` has to be on Maven
   Central in the version `dref-java/pom.xml` names.
2. **Push `main`** and wait until its CI run is green: the workflow that publishes runs no tests.
3. **Maven Central**: push a tag. `.github/workflows/publish.yml` then runs `mvn -Prelease clean deploy`
   (sources, javadoc, signatures, upload), and the version is public without another question.

   ```bash
   git tag v0.3.1 && git push origin v0.3.1
   ```

4. **npm**, `@dref/validator` first:

   ```bash
   (cd dref-ts && npm ci && npm publish)
   ```

   then `@dref/react`, which must ask for the published version and not for the folder next to it:

   ```bash
   (cd dref-react && npm ci && npm pkg set 'dependencies.@dref/validator=0.3.1' && npm publish; git checkout package.json)
   ```

5. **dref.dev** last: its build takes the specification and the packages from this repository.

To publish on Maven Central by hand, with a `central` server in `~/.m2/settings.xml` holding the Portal token and a
GPG key in your keyring:

```bash
(cd dref-java && mvn -Prelease clean deploy)
```

See [CONTRIBUTING.md](CONTRIBUTING.md) to work on DRef and [SECURITY.md](SECURITY.md) to
report a vulnerability.

## License

Apache-2.0 © 2026 [STRIMS AB](https://strims.com). See [LICENSE](LICENSE) and [NOTICE](NOTICE).
