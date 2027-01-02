import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MESSAGES, SAMPLE_DOMAINS, coherenceHints, messageText, resolveModels, validateDomain, validateInstance } from '../dist/index.js';

const cases = (name) => JSON.parse(readFileSync(new URL(`../../dref-spec/conformance/${name}.json`, import.meta.url), 'utf8')).cases;

/** The codes of a message and of the messages inside it. */
const codesIn = (value) =>
  Array.isArray(value) ? value.flatMap(codesIn)
    : value?.code ? [value.code, ...Object.values(value.values ?? {}).flatMap(codesIn)] : [];

test('messages: every error of the shared domains says what its message says, by a code of its rule', () => {
  for (const { name, domain } of cases('domains').filter((c) => !c.domain.chain)) {
    const { errors, warnings } = validateDomain(domain);
    for (const { rule, message, wording } of [...errors, ...warnings]) {
      assert.equal(messageText(wording), message, name);
      assert.equal(wording.code.split('.')[0], rule, `${name}: ${message}`);
      for (const code of codesIn(wording)) assert.ok(Object.hasOwn(MESSAGES, code), code);
      assert.ok(!/\{\w+\}/.test(message.replace(/template has.*/, '')), `${name}: ${message} has a value left out`);
    }
  }
});

test('messages: a message in another language keeps its values, and the parts of it are in that language too', () => {
  const model = resolveModels({ name: 'D', models: [{ name: 'M', properties: [
    { name: 'id', type: 'String', key: true }, { name: 'n', type: 'Number', rules: [{ type: 'lessThan', param: 5 }] },
  ] }] })[0];
  const { errors } = validateInstance({ id: ['a'], n: 7 }, model);
  const swedish = { 'type.string': 'Väntade en text, fick {got}.', 'kind.array': 'en lista', lessThan: 'Måste vara under {param}.' };
  assert.deepEqual(errors.map((e) => messageText(e.wording, (code) => swedish[code])), ['Väntade en text, fick en lista.', 'Måste vara under 5.']);
});

test('messages: words for the rule alone stand for each of its messages, and English for what has none', () => {
  const wording = { code: 'required.field', values: { field: 'id' } };
  assert.equal(messageText(wording, (code) => ({ required: 'Saknas: {field}' })[code]), 'Saknas: id');
  assert.equal(messageText(wording, () => undefined), "Field 'id' is required.");
  assert.equal(messageText({ code: 'required.field', values: { field: '{code}' } }), "Field '{code}' is required.", 'a value is not read as a message');
});

test('messages: every hint has its wording', () => {
  const property = (type, rules = []) => ({ name: 'code', type, rules });
  const hints = [...SAMPLE_DOMAINS.map((s) => s.document), { name: 'D', models: [
    { name: 'A', properties: [property('String', [{ type: 'email' }, { type: 'lowercase' }])] },
    { name: 'B', properties: [property('String', [{ type: 'lowercase' }, { type: 'email' }])] },
    { name: 'C', properties: [property('String')] },
    ...['E', 'F', 'G', 'H'].map((name) => ({ name, properties: [property('Integer')] })),
  ] }].flatMap(coherenceHints);
  assert.ok(hints.length > 5);
  for (const { rule, message, wording } of hints) {
    assert.equal(messageText(wording), message);
    assert.equal(wording.code.split('.')[0], rule);
  }
  assert.ok(hints.some((h) => h.message === "'code' is a String here, an Integer in E, F, G and 1 more."));
});
