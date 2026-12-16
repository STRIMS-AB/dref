import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyModel,
  defaultRelationAs,
  diffCompatibility,
  formatDisplay,
  fromDocument,
  isDomainCompatible,
  isValidTtl,
  parseTtlSeconds,
  resolveModels,
  toDocument,
  validateDomain,
  validateModel,
  validateWrite
} from '../dist/index.js';

test('DRef 1.1: ttl, display, and defaultRelationAs', () => {
  assert.equal(parseTtlSeconds('5s'), 5);
  assert.equal(parseTtlSeconds('1M'), 2592000);
  assert.equal(parseTtlSeconds('1y'), 31536000);
  assert.equal(isValidTtl('0d'), false);
  assert.equal(formatDisplay('{first} {last}', { first: 'Ada', last: 'Lovelace' }), 'Ada Lovelace');
  assert.equal(formatDisplay('name', { name: 'Bolt' }), 'Bolt');
  assert.equal(defaultRelationAs('customerId'), 'customer');
  assert.equal(defaultRelationAs('tag_ids'), 'tags');
  assert.equal(defaultRelationAs('noneId'), null);
});

test('DRef 1.1: classifyModel distinguishes bounded entity vs configuration and event vs value', () => {
  assert.equal(classifyModel({ name: 'Product', count: { max: 50000 }, properties: [{ name: 'id', type: 'String', key: true }] }), 'entity');
  assert.equal(classifyModel({ name: 'Settings', count: { max: 1 }, properties: [{ name: 'id', type: 'String', key: true }] }), 'configuration');
  assert.equal(classifyModel({ name: 'Evt', properties: [{ name: 'id', type: 'String', key: true, immutable: true }] }), 'event');
  assert.equal(classifyModel({ name: 'Val', properties: [{ name: 'x', type: 'Number', rules: [{ type: 'immutable' }] }] }), 'value');
});

test('DRef 1.1: composer round-trips 1.1 fields and validator checks relations/display/ttl', () => {
  const doc = {
    name: 'shop',
    defaults: {
      fields: {
        Email: { type: 'String', description: 'Email', sensitivity: 'personal', searchable: true }
      }
    },
    models: [
      {
        name: 'Customer',
        display: '{email}',
        deprecated: true,
        ttl: '30d',
        properties: [
          { name: 'id', type: 'String', key: true },
          { name: 'email', type: 'Email' }
        ]
      },
      {
        name: 'Order',
        properties: [
          { name: 'id', type: 'String', key: true },
          { name: 'customerId', type: '#Customer', relation: { as: 'customer', inverse: 'orders' } },
          { name: 'total', type: 'Number', unit: 'EUR', searchable: false, deprecated: true }
        ]
      }
    ]
  };
  assert.equal(validateDomain(doc).isValid, true, JSON.stringify(validateDomain(doc).errors));
  const round = toDocument(fromDocument(doc));
  assert.deepEqual(round.models[0].display, '{email}');
  assert.equal(round.models[0].deprecated, true);
  assert.deepEqual(round.models[1].properties[1].relation, { as: 'customer', inverse: 'orders' });
  assert.equal(round.models[1].properties[2].unit, 'EUR');
  assert.equal(round.models[1].properties[2].searchable, false);

  const [customer, order] = resolveModels(doc);
  assert.equal(customer.properties[1].sensitivity, 'personal');
  assert.equal(order.properties[1].referenceModelName, 'Customer');

  const bad = validateModel({
    name: 'Bad',
    ttl: 'nope',
    display: '{missing}',
    mapsFrom: [{ name: 'M', fields: [{ from: 'a', to: 'ghost' }] }],
    properties: [{ name: 'id', type: 'String', key: true, relation: { as: 'x' } }]
  });
  assert.equal(bad.isValid, false);
  assert.ok(bad.errors.some((e) => e.field === 'ttl'));
  assert.ok(bad.errors.some((e) => e.rule === 'unknownDisplayProperty'));
  assert.ok(bad.errors.some((e) => e.rule === 'unknownMappingTarget'));
  assert.ok(bad.errors.some((e) => e.rule === 'invalidRelation'));
});

test('DRef 1.1: validateWrite with previous/requireUnowned and diffCompatibility', () => {
  const order = {
    name: 'Order',
    authority: 'client',
    properties: [
      { name: 'id', type: 'String', key: true, required: true, rules: [{ type: 'immutable' }] },
      { name: 'note', type: 'String' },
      { name: 'status', type: 'String', authority: 'internal', required: true }
    ]
  };
  assert.equal(validateWrite({ id: '1' }, order, 'client', undefined, undefined, null, false).isValid, true);
  assert.equal(validateWrite({ id: '1', note: 'b', status: 'open' }, order, 'client', undefined, undefined, { id: '1', note: 'a', status: 'open' }).isValid, true);
  assert.equal(validateWrite({ id: '1', note: 'b', status: 'paid' }, order, 'client', undefined, undefined, { id: '1', note: 'a', status: 'open' }).isValid, false);
  assert.equal(validateWrite({ id: '2', note: 'a', status: 'open' }, order, null, undefined, undefined, { id: '1', note: 'a', status: 'open' }).isValid, false);

  const before = { name: 'd', models: [order] };
  const afterOk = { name: 'd', models: [{ ...order, deprecated: true, properties: [...order.properties, { name: 'extra', type: 'String' }] }] };
  assert.equal(isDomainCompatible(diffCompatibility(before, afterOk)), true);
  const afterBad = { name: 'd', models: [{ ...order, properties: order.properties.slice(0, 2) }] };
  assert.equal(isDomainCompatible(diffCompatibility(before, afterBad)), false);
});
