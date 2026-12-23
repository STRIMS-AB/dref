import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  classifyModel,
  diffCompatibility,
  durableModel,
  effectiveSensitivity,
  formatDisplay,
  isDomainCompatible,
  mapInstance,
  resolveModels,
  validateDomain,
  validateInstance,
  validateWrite
} from '../dist/index.js';

// The cases that every implementation of DRef answers the same way: ../../dref-spec/conformance.
// Its README says what each question is and how the answers are compared.
const CASES = new URL('../../dref-spec/conformance/', import.meta.url);

/** The longest a case may take, in milliseconds. It takes a few. */
const LIMIT = 1000;

/** What a case may hold beside its name, its question, its domain and the answer. */
const KEYS = {
  validateDomain: [],
  validateInstance: ['model', 'data', 'stored'],
  validateWrite: ['model', 'data', 'writer', 'previous', 'requireUnowned'],
  compatibility: ['after', 'judges'],
  mapping: ['model', 'mapping', 'data', 'withoutModel'],
  display: ['model', 'data'],
  effectiveSensitivity: ['model'],
  durable: ['model'],
  classification: [],
};

/** Fails on a key that is not known: a case that is half understood is not passed. */
function onlyKeys(object, known, what) {
  const unknown = Object.keys(object).filter((key) => !known.includes(key));
  assert.deepEqual(unknown, [], `${what} holds something this test does not understand`);
}

/** The document a case names, writes out, or gives in the short form for a chain. */
function documentOf(file, given) {
  if (typeof given === 'string') {
    assert.ok(Object.hasOwn(file.domains ?? {}, given), `no domain '${given}' in the file`);
    return file.domains[given];
  }
  if (!given.chain) return given;
  onlyKeys(given, ['chain'], 'the chain');
  onlyKeys(given.chain, ['length', 'times', 'width'], 'the chain');
  const { length, times, width } = given.chain;
  const properties = (count, type) =>
    Array.from({ length: count }, (_, i) => ({ name: `p${i + 1}`, type, rules: [{ type: 'immutable' }] }));
  return {
    name: 'Chain',
    models: Array.from({ length }, (_, i) => ({
      name: `V${i + 1}`,
      properties: i + 1 < length ? properties(times, `@V${i + 2}`) : properties(width, 'Number'),
    })),
  };
}

/** The function a caller gives to judge an extension, from its short form. */
function judgeOf(judge) {
  onlyKeys(judge, ['same', 'answer'], 'the judge');
  if (judge.answer !== undefined) return () => judge.answer;
  assert.equal(typeof judge.same, 'string', 'a judge says what is the same, or answers');
  const table = (block) => JSON.stringify(block?.[judge.same]);
  return (before, after) => (table(before) === table(after) ? 'NON_BREAKING' : 'BREAKING');
}

/** What DRef answers to a case. */
function answer(c, domain, after, judges) {
  if (c.ask === 'validateDomain') return validateDomain(domain);
  if (c.ask === 'compatibility') {
    const changes = diffCompatibility(domain, after, judges);
    return { compatible: isDomainCompatible(changes), changes };
  }
  const models = resolveModels(domain);
  if (c.ask === 'classification') return Object.fromEntries(models.map((m) => [m.name, classifyModel(m)]));

  const model = models.find((m) => m.name === c.model);
  assert.ok(model, `no model '${c.model}' in the domain`);
  const formats = domain.defaults?.formats;
  switch (c.ask) {
    case 'validateInstance':
      return validateInstance(c.data, c.stored ? durableModel(model) : model, undefined, formats);
    case 'validateWrite':
      return validateWrite(c.data, model, c.writer, undefined, formats, c.previous, c.requireUnowned);
    case 'mapping': {
      const mapping = model.mapsFrom?.find((m) => m.name === c.mapping);
      assert.ok(mapping, `no mapping '${c.mapping}' in the model`);
      return mapInstance(c.data, mapping, c.withoutModel ? undefined : { targetModel: model, formats }).instance;
    }
    case 'display':
      return formatDisplay(model, c.data);
    case 'effectiveSensitivity':
      return Object.fromEntries(model.properties.map((p) => [p.name, effectiveSensitivity(p)]));
    case 'durable':
      return durableModel(model).properties.map((p) => p.name);
    default:
      return assert.fail(`the question '${c.ask}' is not understood`);
  }
}

/** A list without its order: what it holds, each item with only the given keys, as sorted texts. */
const unordered = (items, keys) =>
  items.map((item) => JSON.stringify(keys.filter((k) => item[k] !== undefined).map((k) => [k, item[k]]))).sort();

/** A record in which a property that is null is absent, at every level. */
function withoutNulls(value) {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => [k, withoutNulls(v)])
  );
}

function compare(c, got) {
  switch (c.ask) {
    case 'validateDomain':
    case 'validateInstance':
    case 'validateWrite':
      onlyKeys(c.expect, ['errors', 'warnings'], 'the answer');
      for (const severity of ['errors', 'warnings']) {
        const expected = c.expect[severity] ?? [];
        expected.forEach((e) => onlyKeys(e, ['field', 'rule'], 'the answer'));
        assert.deepEqual(unordered(got[severity], ['field', 'rule']), unordered(expected, ['field', 'rule']), severity);
      }
      assert.equal(got.isValid, got.errors.length === 0, 'valid is: without an error');
      for (const issue of [...got.errors, ...got.warnings]) assert.ok(issue.message, 'every error and warning has a message');
      return;
    case 'compatibility': {
      const keys = ['severity', 'code', 'model', 'property', 'extension'];
      onlyKeys(c.expect, ['compatible', 'changes'], 'the answer');
      c.expect.changes.forEach((change) => onlyKeys(change, keys, 'the answer'));
      assert.deepEqual(unordered(got.changes, keys), unordered(c.expect.changes, keys));
      assert.equal(got.compatible, c.expect.compatible, 'compatible');
      return;
    }
    case 'mapping':
      assert.deepEqual(withoutNulls(got), withoutNulls(c.expect));
      return;
    default:
      assert.deepEqual(got, c.expect);
  }
}

const files = readdirSync(CASES).filter((name) => name.endsWith('.json'));
assert.ok(files.length > 0, 'the shared cases are there');

for (const name of files) {
  const file = JSON.parse(readFileSync(new URL(name, CASES), 'utf8'));
  test(`shared cases: ${name}`, async (t) => {
    onlyKeys(file, ['about', 'domains', 'cases'], name);
    assert.ok(file.cases.length > 0, 'the file has cases');
    for (const c of file.cases) {
      await t.test(c.name, () => {
        assert.ok(Object.hasOwn(KEYS, c.ask), `the question '${c.ask}' is not understood`);
        onlyKeys(c, ['name', 'ask', 'domain', 'expect', 'mayRefuse', ...KEYS[c.ask]], 'the case');

        const domain = documentOf(file, c.domain);
        const after = c.after === undefined ? undefined : documentOf(file, c.after);
        const judges = Object.fromEntries(Object.entries(c.judges ?? {}).map(([key, judge]) => [key, judgeOf(judge)]));
        const given = structuredClone([c, domain, after]);
        const start = performance.now();
        let got;
        try {
          got = answer(c, domain, after, judges);
        } catch (e) {
          if (!c.mayRefuse || e instanceof assert.AssertionError) throw e;
        }
        const took = performance.now() - start;
        if (got !== undefined) compare(c, got);
        assert.deepEqual([c, domain, after], given, 'what a function is given stays as it was');
        assert.ok(took < LIMIT, `took ${Math.round(took)} ms`);
      });
    }
  });
}
