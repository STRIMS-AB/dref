import test from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_DOMAINS, addProperty, applySample, coherenceHints, createDraft, exampleInstance, fromDocument, resolveModels, toDocument, updateProperty, validateDomain, validateInstance } from '../dist/index.js';

test('samples: each is a whole, valid domain that agrees with itself', () => {
  assert.deepEqual(SAMPLE_DOMAINS.map((s) => s.id), ['shop', 'bookings', 'support']);
  for (const sample of SAMPLE_DOMAINS) {
    const doc = sample.document;
    const result = validateDomain(doc);
    assert.deepEqual(result.errors, [], sample.id);
    assert.deepEqual(result.warnings, [], sample.id);
    assert.deepEqual(coherenceHints(doc), [], `${sample.id} gets no hint: a sample shows how a domain agrees with itself`);
    assert.match(sample.description, /[.]$/);
    assert.ok(doc.models.length >= 3 && doc.scopes.length >= 2, `${sample.id} has scopes and several models`);
    for (const model of doc.models) {
      assert.ok(doc.scopes.some((s) => s.name === model.scope), `${sample.id}: ${model.name} is in a scope of the domain`);
      assert.equal(model.properties.filter((p) => p.key).length, 1, `${sample.id}: ${model.name} has one key`);
      assert.ok(model.description, `${sample.id}: ${model.name} says what it is`);
    }
    // Every field type it declares is used
    const used = new Set(doc.models.flatMap((m) => m.properties.map((p) => p.type)));
    for (const name of Object.keys(doc.defaults.fields)) assert.ok(used.has(name), `${sample.id} declares ${name} and uses it`);
  }
});

test('samples: the example record of every model is valid', () => {
  for (const sample of SAMPLE_DOMAINS) {
    const models = resolveModels(sample.document);
    for (const model of models) {
      const record = exampleInstance(sample.document, model.name);
      assert.deepEqual(validateInstance(record, model, undefined, sample.document.defaults?.formats).errors, [], `${sample.id}.${model.name}: ${JSON.stringify(record)}`);
    }
  }
  assert.match(exampleInstance(SAMPLE_DOMAINS[0].document, 'Order').customer, /^cus_[a-z0-9]{6,24}$/, 'an order names its customer by the customer\'s key');
});

test('samples: a draft that starts from one keeps what is its own', () => {
  const mine = { ...createDraft({ name: 'Payment Gateway', description: 'Ours' }),
    scopes: [{ name: 'default' }, { name: 'sales', description: 'Our sales' }],
    fields: { email: { type: 'String', rules: [{ type: 'email' }, { type: 'lowercase' }] } } };
  const doc = toDocument(applySample(mine, SAMPLE_DOMAINS[0]));
  assert.equal(doc.name, 'Payment Gateway');
  assert.equal(doc.description, 'Ours');
  assert.deepEqual(doc.scopes.map((s) => s.name), ['default', 'sales', 'catalog'], 'its scopes stay, the sample\'s come beside them');
  assert.equal(doc.scopes[1].description, 'Our sales');
  assert.deepEqual(doc.defaults.fields.email.rules.map((r) => r.type), ['email', 'lowercase'], 'a field type the domain has is not replaced');
  assert.ok(doc.defaults.fields.amountMinor, 'the ones it lacks come with the sample');
  assert.deepEqual(doc.models.map((m) => m.name), ['Product', 'Customer', 'Order', 'OrderLine']);
  assert.deepEqual(validateDomain(doc).errors, []);
});

test('samples: a model keeps its description through the editor\'s draft and back', () => {
  for (const sample of SAMPLE_DOMAINS) {
    const back = toDocument(applySample(createDraft({ name: 'Mine' }), sample));
    assert.deepEqual(back.models.map((m) => m.description), sample.document.models.map((m) => m.description), sample.id);
  }
});

test('samples: a property keeps the identity its host gave it, through a rename', () => {
  const doc = { name: 'Mine', models: [{ name: 'Item', properties: [{ id: 'p_1', name: 'id', type: 'String', key: true }, { id: 'p_2', name: 'label', type: 'String' }, { name: 'note', type: 'String' }] }] };
  const draft = fromDocument(doc);
  assert.deepEqual(toDocument(draft).models[0].properties, doc.models[0].properties, 'as it came, a property without one stays without');
  const renamed = toDocument(updateProperty(draft, 0, 1, { name: 'title' })).models[0].properties[1];
  assert.deepEqual([renamed.id, renamed.name], ['p_2', 'title'], 'the host can tell it is the same property');
  assert.equal(toDocument(addProperty(draft, 0, { name: 'extra' })).models[0].properties[3].id, undefined, 'a new property has none until the host gives it one');
});
