import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTER_FIELD_TYPES, BUILTIN_FIELD_TYPES, applyFieldType, coherenceHints, exampleInstance, fromDocument, resolveModels, toDocument, validateDomain, validateInstance } from '../dist/index.js';

const domain = {
  name: 'Starters',
  defaults: { fields: Object.fromEntries(STARTER_FIELD_TYPES.map((s) => [s.name, s.definition])) },
  models: [{ name: 'Sample', properties: [{ name: 'id', type: 'String', key: true }, ...STARTER_FIELD_TYPES.map((s) => ({ name: s.name, type: s.name }))] }],
};

test('starters: each is a field type a domain can take as it is', () => {
  const names = STARTER_FIELD_TYPES.map((s) => s.name);
  assert.equal(new Set(names).size, names.length, 'one name each');
  for (const s of STARTER_FIELD_TYPES) {
    assert.match(s.name, /^[a-z][a-zA-Z0-9]*$/, `${s.name} is written as field types are`);
    assert.equal(BUILTIN_FIELD_TYPES.has(s.name), false);
    assert.match(s.description, /[.]$/, `${s.name} says what it holds in a sentence`);
    assert.equal(BUILTIN_FIELD_TYPES.has(s.definition.type), true, `${s.name} stands on a builtin`);
  }
  const result = validateDomain(domain);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(coherenceHints(domain), [], 'a property that uses its field type agrees with it');
});

test('starters: each takes the values its sentence names and refuses the usual mistakes', () => {
  const model = resolveModels(domain).find((m) => m.name === 'Sample');
  const check = (name, value) => validateInstance({ id: '1', [name]: value }, model).errors.length === 0;
  const good = { email: 'ana@example.com', url: 'https://example.com/a', uuid: '3f2b8c1e-5d47-4a6b-9c0e-7f1a2b3c4d5e', countryCode: 'SE', currencyCode: 'EUR',
    languageCode: 'pt-BR', amountMinor: 1250, percentage: 12.5, phoneNumber: '+46701234567', slug: 'summer-sale', nonEmptyText: 'Ana Ruiz' };
  const bad = { email: 'ana@', url: 'example.com', uuid: '1234', countryCode: 'se', currencyCode: 'EURO', languageCode: 'english please', amountMinor: -1,
    percentage: 101, phoneNumber: '0701234567', slug: 'Summer Sale', nonEmptyText: ' Ana ' };
  assert.deepEqual(Object.keys(good).sort(), STARTER_FIELD_TYPES.map((s) => s.name).sort(), 'every starter is tried');
  for (const name of Object.keys(good)) {
    assert.equal(check(name, good[name]), true, `${name} takes ${JSON.stringify(good[name])}`);
    assert.equal(check(name, bad[name]), false, `${name} refuses ${JSON.stringify(bad[name])}`);
  }
  assert.equal(check('amountMinor', 12.5), false, 'money in minor units is a whole number');
  // And the example of a model that uses them all is valid
  assert.deepEqual(validateInstance(exampleInstance(domain, 'Sample'), model).errors, []);
});

test('starters: a property named like a field type of the domain, and still plain, is told so', () => {
  const starter = (name) => STARTER_FIELD_TYPES.find((s) => s.name === name).definition;
  const doc = { name: 'Shop', defaults: { fields: { email: starter('email'), percentage: starter('percentage'), url: starter('url') } }, models: [
    // url is a number here: another type than the field type, so the name says nothing
    { name: 'Customer', properties: [{ name: 'id', type: 'String', key: true }, { name: 'email', type: 'String' }, { name: 'url', type: 'Integer' }] },
    { name: 'Lead', properties: [{ name: 'id', type: 'String', key: true }, { name: 'email', type: 'email' }] },
    // percentage has rules of its own: it was written on purpose
    { name: 'Offer', properties: [{ name: 'id', type: 'String', key: true }, { name: 'percentage', type: 'Number', rules: [{ type: 'positive' }] }] },
    // url writes out by hand what the field type url holds
    { name: 'Page', properties: [{ name: 'id', type: 'String', key: true }, { name: 'url', type: 'String', required: true, rules: [{ type: 'url' }, { type: 'immutable' }] }] },
  ] };
  const hints = coherenceHints(doc);
  assert.deepEqual(hints.map((h) => `${h.model}.${h.property} ${h.rule}`), ['Customer.email sameNameRules', 'Customer.url sameNameType',
    'Page.url sameNameType', 'Page.url namedFieldType']);
  assert.equal(hints[0].message, "'email' has no rules here; in Lead it is an email.");
  assert.equal(hints[3].message, "'url' repeats the rules of the domain's field type url.");
  const page = toDocument(applyFieldType(fromDocument(doc), hints[3].fieldType)).models.find((m) => m.name === 'Page').properties[1];
  assert.deepEqual([page.type, page.rules], ['url', [{ type: 'immutable' }]], 'the rule the type carries leaves the property; its marker stays');
  // Alone in the domain, the name is the only thing that says so
  doc.models.splice(1, 1);
  const alone = coherenceHints(doc).filter((h) => h.property === 'email');
  assert.deepEqual(alone.map((h) => `${h.model}.${h.property} ${h.rule}`), ['Customer.email namedFieldType']);
  assert.equal(alone[0].message, "'email' is a String here; the domain has a field type email.");
  assert.deepEqual(alone[0].fieldType, { name: 'email', members: [{ model: 'Customer', property: 'email' }] });
  const after = toDocument(applyFieldType(fromDocument(doc), alone[0].fieldType));
  assert.equal(after.models[0].properties[1].type, 'email');
  assert.deepEqual(coherenceHints(after).filter((h) => h.property === 'email'), []);
});
