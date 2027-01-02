import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyModel,
  classifyModels,
  diffCompatibility,
  durableModel,
  effectiveAuthority,
  effectiveEphemeral,
  effectiveSensitivity,
  embeddedValueName,
  equalValues,
  exampleInstance,
  formatDisplay,
  isDomainCompatible,
  isEmbeddedValue,
  locateErrors,
  mapInstance,
  resolveModels,
  validateDomain,
  validateInstance,
  validateModel,
  validateWrite
} from '../dist/index.js';

const immutable = [{ type: 'immutable' }];
const report = (result) => result.errors.map((e) => `${e.field} ${e.rule}`);
const changes = (before, after, judges) => diffCompatibility(before, after, judges).map((c) => `${c.severity} ${c.code}`);

/** Deliveries: where each one is now, the stops it makes, and the positions a driver's phone reports. */
function deliveries() {
  return {
    name: 'Deliveries',
    extensions: { 'acme.storage': { database: 'deliveries' } },
    models: [
      {
        name: 'Position',
        properties: [
          { name: 'lat', type: 'Number', required: true, rules: immutable },
          { name: 'lon', type: 'Number', required: true, rules: immutable }
        ]
      },
      {
        name: 'Stop',
        properties: [
          { name: 'address', type: 'String', required: true, sensitivity: 'personal', rules: [...immutable, { type: 'notEmpty' }] },
          { name: 'position', type: '@Position', rules: immutable },
          { name: 'done', type: 'Boolean', required: true, rules: immutable }
        ]
      },
      {
        name: 'Delivery',
        extensions: { 'acme.storage': { table: 'deliveries' } },
        properties: [
          { name: 'id', type: 'String', required: true, key: true, rules: immutable },
          { name: 'position', type: '@Position', required: true, ephemeral: true, extensions: { 'acme.map': { layer: 'drivers' } } },
          { name: 'stops', type: '@Stop', list: true, rules: [{ type: 'range', param: { min: 1, max: 5 } }] },
          { name: 'note', type: 'String', authority: 'client' }
        ]
      },
      {
        name: 'PositionReport',
        authority: 'client',
        ephemeral: true,
        properties: [
          { name: 'number', type: 'Integer', required: true, key: true, rules: immutable },
          { name: 'position', type: '@Position', required: true, rules: immutable }
        ]
      }
    ]
  };
}

const modelOf = (domain, name) => resolveModels(domain).find((m) => m.name === name);

/** A domain whose `Holder` has the given properties, beside a value model with the given attributes. */
const holding = (properties, place = {}) => ({
  name: 'Shop',
  models: [
    { name: 'Place', properties: [{ name: 'city', type: 'String', rules: immutable }], ...place },
    { name: 'Holder', properties: [{ name: 'id', type: 'String', key: true }, ...properties] }
  ]
});

/** Value models that each hold the next one `times` times; the last one holds a number. */
const chain = (length, times) => ({
  name: 'Chain',
  models: Array.from({ length }, (_, i) => ({
    name: `V${i}`,
    properties: i + 1 < length
      ? Array.from({ length: times }, (_, k) => ({ name: `p${k}`, type: `@V${i + 1}`, rules: immutable }))
      : [{ name: 'n', type: 'Number', rules: immutable }]
  }))
});

function milliseconds(run) {
  const start = performance.now();
  run();
  return performance.now() - start;
}

test('DRef 1.2: @ValueModel embedding resolves and validates recursively (single and list)', () => {
  assert.equal(isEmbeddedValue('@Position'), true);
  assert.equal(isEmbeddedValue('#Customer'), false);
  assert.equal(embeddedValueName('@Position'), 'Position');

  const domain = deliveries();
  assert.deepEqual(report(validateDomain(domain)), []);
  assert.equal(classifyModel(modelOf(domain, 'Position')), 'value');
  assert.equal(classifyModel(modelOf(domain, 'PositionReport')), 'event');
  const delivery = modelOf(domain, 'Delivery');
  const position = delivery.properties.find((p) => p.name === 'position');
  assert.equal(position.embeddedModelName, 'Position');
  assert.equal(position.embeddedModel.name, 'Position');

  const live = {
    id: 'd1',
    position: { lat: 59.86, lon: 17.64 },
    stops: [{ address: 'Storgatan 1', position: { lat: 59.85, lon: 17.63 }, done: true }],
    note: 'Ring twice.'
  };
  assert.deepEqual(report(validateInstance(live, delivery)), []);

  assert.deepEqual(report(validateInstance({
    ...live,
    position: { lat: 'north', lon: 17.64 },
    stops: [{ address: 'Storgatan 1', done: true }, { address: ' ', position: { lat: 1 }, done: 'yes' }]
  }, delivery)), ['position.lat type', 'stops[1].address notEmpty', 'stops[1].position.lon required', 'stops[1].done type'],
  'an error says where it is, through values and lists');
  assert.deepEqual(report(validateInstance({ ...live, position: 42, stops: [null] }, delivery)), ['position type', 'stops[0] type']);
  assert.deepEqual(report(validateInstance({ ...live, stops: { address: 'Storgatan 1', done: true } }, delivery)), ['stops type']);
});

test('DRef 1.2: rejects invalid @ValueModel targets, cycles, keys, and scalar rules', () => {
  const domain = {
    name: 'Bad',
    models: [
      { name: 'User', properties: [{ name: 'id', type: 'String', key: true }] },
      { name: 'LoopA', properties: [{ name: 'b', type: '@LoopB', rules: immutable }] },
      { name: 'LoopB', properties: [{ name: 'a', type: '@LoopA', rules: immutable }] },
      {
        name: 'Holder',
        properties: [
          { name: 'id', type: 'String', key: true },
          { name: 'badEntity', type: '@User' },
          { name: 'missing', type: '@Ghost' },
          { name: 'badName', type: '@ghost' },
          { name: 'asKey', type: '@LoopA', key: true },
          { name: 'badRule', type: '@LoopA', rules: [{ type: 'positive' }] },
          { name: 'related', type: '@LoopA', relation: { as: 'loop' } }
        ]
      }
    ]
  };
  assert.deepEqual(report(validateDomain(domain)), [
    'asKey embeddedValueKey',
    'badRule ruleType',
    'related invalidRelation',
    'LoopA.b embeddedValueCycle',
    'LoopB.a embeddedValueCycle',
    'Holder.badEntity embeddedValueNotValue',
    'Holder.missing unknownEmbeddedValue',
    'Holder.badName embeddedValue'
  ], 'the holder leads into the loop and is not on it');
});

test('DRef 1.2: who writes a value and whether it is stored is said where it is held', () => {
  const address = { name: 'address', type: '@Place' };
  assert.deepEqual(report(validateDomain(holding([address], { authority: 'client', ephemeral: false }))),
    ['Place embeddedValueAuthority', 'Place embeddedValueEphemeral']);
  const inside = { properties: [{ name: 'city', type: 'String', authority: 'internal', ephemeral: true, rules: immutable }] };
  assert.deepEqual(report(validateDomain(holding([address, { name: 'other', type: '@Place' }], inside))),
    ['Place.city embeddedValueAuthority', 'Place.city embeddedValueEphemeral'], 'once, however many properties hold it');
  assert.deepEqual(report(validateDomain(holding([], { authority: 'client', ephemeral: true }))), [], 'a value that nothing holds says it for itself');

  const holder = modelOf(holding([{ ...address, authority: 'client' }]), 'Holder');
  assert.equal(effectiveAuthority(holder.properties[1], holder), 'client');
  assert.deepEqual(report(validateWrite({ address: { city: 'Uppsala' } }, holder, 'client')), []);
  assert.deepEqual(report(validateWrite({ address: { city: 'Uppsala' } }, holder, 'internal')), ['address authority'], 'one error, on the property that holds the value');
});

test('DRef 1.2: the effective sensitivity is the highest inside a value, all the way down', () => {
  const delivery = modelOf(deliveries(), 'Delivery');
  const sensitivities = Object.fromEntries(delivery.properties.map((p) => [p.name, effectiveSensitivity(p)]));
  assert.deepEqual(sensitivities, { id: 'internal', position: 'internal', stops: 'personal', note: 'internal' });

  const own = modelOf(holding([{ name: 'a', type: '@Place', sensitivity: 'secret' }, { name: 'b', type: '@Place', sensitivity: 'public' }]), 'Holder');
  assert.equal(effectiveSensitivity(own.properties[1]), 'secret', 'its own counts too');
  assert.equal(effectiveSensitivity(own.properties[2]), 'internal', 'and does not lower what is inside');
  assert.equal(effectiveSensitivity({ name: 'plain', type: 'String', sensitivity: 'public' }), 'public');
});

test('DRef 1.2: ephemeral follows the model, and the durable model is what a stored record is checked against', () => {
  const [, , delivery, positionReport] = resolveModels(deliveries());
  const ephemeral = (model) => model.properties.filter((p) => effectiveEphemeral(p, model)).map((p) => p.name);
  assert.deepEqual(ephemeral(delivery), ['position']);
  assert.deepEqual(ephemeral(positionReport), ['number', 'position']);
  assert.equal(effectiveEphemeral({ name: 'number', type: 'Integer', ephemeral: false }, positionReport), false, 'its own word first');

  const stored = { id: 'd1', stops: [{ address: 'Storgatan 1', done: false }] };
  const before = structuredClone(delivery);
  const durable = durableModel(delivery);
  assert.deepEqual(report(validateInstance(stored, delivery)), ['position required'], 'the live record has a position');
  assert.deepEqual(report(validateInstance(stored, durable)), []);
  assert.deepEqual({ ...durable, properties: [] }, { ...delivery, properties: [] }, 'nothing else changes');
  assert.deepEqual(durable.properties, delivery.properties.filter((p) => p.name !== 'position'));
  assert.deepEqual(delivery, before, 'the model it is made from stays as it was');
  assert.deepEqual(durableModel(positionReport).properties, []);
});

test('DRef 1.2: what is stored is stored with its key', () => {
  const run = (model, ...properties) => report(validateModel({ name: 'Run', ...model, properties }));
  const id = { name: 'id', type: 'String', key: true };
  const distance = { name: 'distance', type: 'Number' };
  assert.deepEqual(run({}, { ...id, ephemeral: true }, distance), ['id ephemeralKey']);
  assert.deepEqual(run({ ephemeral: true }, id, { ...distance, ephemeral: false }), ['id ephemeralKey']);
  assert.deepEqual(run({ ephemeral: true }, id, distance), [], 'nothing of the model is stored');
  assert.deepEqual(run({ ephemeral: true }, { ...id, ephemeral: false }, distance), []);
});

test('DRef 1.2: values that multiply are measured, never opened out', () => {
  const doubling = chain(40, 2);
  let result;
  assert.ok(milliseconds(() => { result = validateDomain(doubling); }) < 100, 'refused in milliseconds');
  const refused = report(result);
  assert.equal(refused.length, 30, 'V29 has 1,024 properties, V30 has 512');
  assert.ok(refused.every((e, i) => e === `V${i} embeddedValueTooLarge`), refused.join());
  assert.deepEqual(report(validateDomain(chain(10, 2))), []);
  assert.ok(milliseconds(() => assert.equal(effectiveSensitivity(resolveModels(doubling)[0].properties[0]), 'internal')) < 100);

  const long = chain(5000, 1);
  assert.deepEqual(report(validateDomain(long)), [], 'a long chain is no recursion');
  assert.equal(effectiveSensitivity(resolveModels(long)[0].properties[0]), 'internal');
});

test('DRef 1.2: an example holds an example of each value, or says why there is none', () => {
  const domain = deliveries();
  const example = exampleInstance(domain, 'Delivery');
  assert.equal(typeof example.position.lat, 'number');
  assert.equal(typeof example.stops[0].address, 'string');
  assert.deepEqual(report(validateInstance(example, modelOf(domain, 'Delivery'))), []);

  const loop = holding([{ name: 'home', type: '@Place' }], { properties: [{ name: 'next', type: '@Place', rules: immutable }] });
  assert.throws(() => exampleInstance(loop, 'Holder'), /No example: the value model 'Place' leads back to itself/);
  assert.ok(milliseconds(() => assert.throws(() => exampleInstance(chain(40, 2), 'V0'), /more than 10,000 values/)) < 500);

  // The same value model twice, one after the other, is no loop
  const twice = exampleInstance(holding([{ name: 'home', type: '@Place' }, { name: 'work', type: '@Place' }]), 'Holder');
  assert.deepEqual([twice.home.city, twice.work.city], ['Stockholm', 'Stockholm']);
});

test('DRef 1.2: values are equal when they hold the same data', () => {
  assert.equal(equalValues({ lat: 1, lon: [1, 'a', null] }, { lon: [1, 'a', null], lat: 1.0 }), true, 'the order of keys says nothing');
  assert.equal(equalValues([1, 2], [2, 1]), false, 'the order of a list does');
  assert.equal(equalValues({ lat: 1 }, { lat: 1, lon: null }), false, 'in an object, null is not absent');
  assert.equal(equalValues('1', 1), false);
  assert.equal(equalValues(null, {}), false);

  const domain = holding([
    { name: 'address', type: '@Place', authority: 'internal' },
    { name: 'places', type: '@Place', list: true, authority: 'client', rules: [{ type: 'unique' }] }
  ], { properties: [{ name: 'city', type: 'String', rules: immutable }, { name: 'floor', type: 'Integer', rules: immutable }] });
  const holder = modelOf(domain, 'Holder');
  const places = [{ city: 'Uppsala', floor: 1 }, { floor: 1, city: 'Uppsala' }];
  assert.deepEqual(report(validateInstance({ places }, holder)), ['places unique']);
  const previous = { id: 'h1', address: { city: 'Uppsala', floor: 1 } };
  const write = { id: 'h1', address: { floor: 1, city: 'Uppsala' }, places: [] };
  assert.deepEqual(report(validateWrite(write, holder, 'client', undefined, undefined, previous)), [], 'an address written in another order has not changed');
});

test('DRef 1.2: a value may be as deep as it likes, but not hold itself', () => {
  const deep = (end) => { let value = end; for (let i = 0; i < 20_000; i++) value = i % 2 ? [value] : { inside: value }; return value; };
  assert.ok(equalValues(deep(1), deep(1.0)));
  assert.ok(!equalValues(deep(1), deep(2)));
  assert.ok(!equalValues(deep(1), [deep(1)]));

  const holder = modelOf(holding([
    { name: 'places', type: '@Place', list: true, rules: [{ type: 'unique' }] },
    { name: 'address', type: '@Place', rules: immutable }
  ]), 'Holder');
  assert.deepEqual(report(validateInstance({ places: [{ note: deep(1) }, { note: deep(2) }] }, holder)), []);
  assert.deepEqual(report(validateInstance({ places: [{ note: deep(1) }, { note: deep(1) }] }, holder)), ['places unique']);
  const write = (note) => report(validateWrite({ address: { note } }, holder, null, undefined, undefined, { address: { note: deep(1) } }));
  assert.deepEqual(write(deep(1)), []);
  assert.deepEqual(write(deep(2)), ['address immutable']);

  const ring = { name: 'ring' };
  ring.self = ring;
  assert.throws(() => equalValues(ring, { name: 'ring', self: { name: 'ring' } }), /holds itself/);
  const shared = { city: 'Lund' };
  assert.ok(equalValues([shared, shared], [{ city: 'Lund' }, { city: 'Lund' }]), 'the same object twice, side by side, is no ring');
});

test('DRef 1.2: what an empty text, null and an empty list are', () => {
  const holder = modelOf(holding([
    { name: 'name', type: 'String', required: true },
    { name: 'nick', type: 'String', rules: [{ type: 'notNull' }] },
    { name: 'address', type: '@Place', rules: [{ type: 'notNull' }] },
    { name: 'places', type: '@Place', list: true, required: true, rules: [{ type: 'notNull', severity: 'warn' }] }
  ]), 'Holder');
  const right = { name: 'Ada', nick: '', address: {}, places: [] };
  assert.deepEqual(report(validateInstance(right, holder)), [], 'an empty text is not null, and an empty list is there');
  assert.deepEqual(report(validateInstance({ ...right, name: '', nick: null, address: null }, holder)), ['name required', 'nick notNull', 'address notNull']);
  assert.deepEqual(report(validateInstance({ ...right, address: '', places: '' }, holder)), ['address type', 'places type'], 'a text is no object and no list');
});

test('DRef 1.2: extensions have an owner and are objects, on the domain, a model and a property', () => {
  const place = (extensions) => validateDomain({ ...holding([{ name: 'a', type: 'String', extensions }], { extensions }), extensions });
  assert.deepEqual(report(place({ 'acme.storage': {}, 'com.acme.web-2': { any: ['thing', 1, null] } })), []);
  const everywhere = ['extensions extensionFormat', 'Place extensionFormat', 'Holder.a extensionFormat'];
  for (const wrong of [{ storage: {} }, { 'Acme.storage': {} }, { 'acme.': {} }, { 'dref.storage': {} }, { 'acme.storage': 'orders' }, { 'acme.storage': null }]) {
    assert.deepEqual(report(place(wrong)), everywhere, JSON.stringify(wrong));
  }
  assert.deepEqual(report(place(null)), [], 'null is as none');
  for (const wrong of ['text', []]) {
    assert.deepEqual(report(place(wrong)), ['models[0].extensions shape', 'models[1].properties[1].extensions shape', 'extensions shape'], JSON.stringify(wrong));
  }
});

test('DRef 1.2: a changed extension is unknown until the caller judges it, on the domain, a model and a property', () => {
  const before = deliveries();
  const after = deliveries();
  after.extensions = { 'acme.storage': { database: 'deliveries', region: 'eu' } };
  after.models[2].extensions = { 'acme.storage': { table: 'delivery' } };
  delete after.models[2].properties[1].extensions;

  const unknown = diffCompatibility(before, after);
  assert.deepEqual(unknown.map(({ message, ...change }) => change), [
    { severity: 'UNKNOWN', code: 'extensionChanged', extension: 'acme.storage' },
    { severity: 'UNKNOWN', code: 'extensionChanged', extension: 'acme.storage', model: 'Delivery' },
    { severity: 'UNKNOWN', code: 'extensionChanged', extension: 'acme.map', model: 'Delivery', property: 'position' }
  ]);
  assert.equal(isDomainCompatible(unknown), false, 'what is not known is not said to be compatible');

  const judged = [];
  const judges = {
    'acme.storage': (was, is) => {
      judged.push([was, is]);
      return was?.table === is?.table ? 'NON_BREAKING' : 'BREAKING';
    },
    'acme.map': (was, is) => (is === undefined ? 'NON_BREAKING' : undefined)
  };
  assert.deepEqual(changes(before, after, judges), ['NON_BREAKING extensionChanged', 'BREAKING extensionChanged', 'NON_BREAKING extensionChanged']);
  assert.deepEqual(judged[1], [{ table: 'deliveries' }, { table: 'delivery' }], 'a judge sees the block before and after');
  assert.deepEqual(changes(before, after, { 'acme.storage': () => 'PERHAPS', 'acme.map': () => undefined }),
    ['UNKNOWN extensionChanged', 'UNKNOWN extensionChanged', 'UNKNOWN extensionChanged'], 'any other answer leaves it unknown');

  const reordered = deliveries();
  reordered.extensions = { 'acme.map': {}, 'acme.storage': { b: 1, a: 2 } };
  assert.deepEqual(changes({ ...reordered, extensions: { 'acme.storage': { a: 2, b: 1 }, 'acme.map': {} } }, reordered), [], 'the order of keys is no change');
});

test('DRef 1.2: null in place of an attribute is as none in a comparison too', () => {
  const none = { scope: null, authority: null, ttl: null, count: null, display: null, ephemeral: null, extensions: null, mapsFrom: null };
  const quiet = { authority: null, sensitivity: null, ephemeral: null, relation: null, rules: null, extensions: null };
  const before = holding([{ name: 'a', type: 'String' }]);
  const after = { ...holding([{ name: 'a', type: 'String', ...quiet }], none), scopes: null, extensions: null };
  assert.deepEqual(report(validateDomain(after)), []);
  assert.deepEqual(changes(before, after), []);
  assert.deepEqual(changes(after, before), []);
});

test('DRef 1.2: what becomes ephemeral, durable or another value', () => {
  const change = (edit) => {
    const after = deliveries();
    edit(Object.fromEntries(after.models.map((m) => [m.name, m])));
    return changes(deliveries(), after);
  };
  assert.deepEqual(change(({ Delivery }) => { Delivery.properties[3].ephemeral = true; }), ['BREAKING propertyMadeEphemeral']);
  assert.deepEqual(change(({ Delivery }) => { delete Delivery.properties[1].ephemeral; }), ['BREAKING propertyMadeDurable'], 'the deliveries stored so far have no position');
  assert.deepEqual(change(({ PositionReport }) => { delete PositionReport.ephemeral; }),
    ['NON_BREAKING modelMadeDurable', 'NON_BREAKING propertyMadeDurable', 'NON_BREAKING propertyMadeDurable'], 'nothing was stored so far');
  assert.deepEqual(change(({ Delivery }) => { Delivery.properties[1].type = '@Stop'; }), ['BREAKING propertyEmbeddedValueChanged']);
  assert.deepEqual(change(({ Delivery }) => { Delivery.properties[1].type = 'String'; }), ['BREAKING propertyTypeChanged', 'BREAKING propertyEmbeddedValueChanged']);
  assert.deepEqual(change(({ Position }) => { Position.properties[0].unit = 'deg'; }), ['NON_BREAKING propertyUnitChanged'], 'on the value model, not where it is held');
});

test('DRef 1.2: a path leads into a value, in a display and in the target of a mapping', () => {
  const place = { properties: [{ name: 'city', type: 'String', rules: immutable }, { name: 'position', type: '@Position', rules: immutable }] };
  const domain = holding([{ name: 'address', type: '@Place' }, { name: 'places', type: '@Place', list: true }, { name: 'parent', type: '#Holder' }], place);
  domain.models.push(deliveries().models[0]);
  const holder = domain.models[1];
  const display = (text) => report(validateDomain({ ...domain, models: domain.models.map((m) => (m === holder ? { ...m, display: text } : m)) }));
  assert.deepEqual(display('{address.city} ({address.position.lat})'), []);
  assert.deepEqual(display('{address}'), ['display embeddedValueDisplay'], 'a value is no text');
  for (const nowhere of ['{address.street}', '{places.city}', '{parent.id}', '{address.city.name}']) {
    assert.deepEqual(display(nowhere), ['display unknownDisplayProperty'], nowhere);
  }
  assert.deepEqual(report(validateModel({ ...holder, display: '{address.anything}' })), [], 'alone, a model does not know the value');

  const model = { ...modelOf(domain, 'Holder'), display: '{address.city}, {address.position.lat}' };
  assert.equal(formatDisplay(model, { address: { city: 'Uppsala', position: { lat: 59.86 } } }), 'Uppsala, 59.86');
  assert.equal(formatDisplay(model, { address: null }), null);

  const mapping = {
    name: 'Row',
    fields: [
      { from: 'home', to: 'address' },
      { from: 'home_city', to: 'address.city' },
      { from: 'lat', to: 'address.position.lat', transform: ['toNumber'] },
      { from: 'lon', to: 'address.position.lon' }
    ]
  };
  const withMapping = (definition) => report(validateDomain({ ...domain, models: domain.models.map((m) => (m === holder ? { ...m, mapsFrom: [definition] } : m)) }));
  assert.deepEqual(withMapping(mapping), []);
  assert.deepEqual(withMapping({ name: 'Row', fields: [{ from: 'a', to: 'address.street' }, { from: 'b', to: 'places.city' }] }),
    ['mapsFrom.Row unknownMappingTarget', 'mapsFrom.Row unknownMappingTarget']);

  const home = { city: 'Lund', floor: 2 };
  const row = { home, home_city: 'Uppsala', lat: '59.86', lon: null };
  assert.deepEqual(mapInstance(row, mapping, { targetModel: model }).instance, { address: { city: 'Uppsala', floor: 2, position: { lat: 59.86 } } });
  assert.deepEqual(home, { city: 'Lund', floor: 2 }, 'the payload stays as it was');
  const inside = { ...mapping, fields: mapping.fields.slice(1) };
  assert.deepEqual(mapInstance({ lat: null }, inside, { targetModel: model }).instance, {}, 'nothing to write inside, so no address');
});

test('classifyModels: what each model is, with what its field types bring', () => {
  assert.deepEqual(classifyModels(deliveries()), ['value', 'value', 'entity', 'event']);
  const domain = {
    name: 'Prices',
    defaults: { fields: { fixed: { type: 'Number', rules: immutable }, rate: { type: 'fixed' } } },
    models: [
      { name: 'Money', properties: [{ name: 'amount', type: 'rate' }] },
      { name: 'Settings', count: { max: 1 }, properties: [{ name: 'vat', type: 'Number' }] },
      { name: 'Broken', properties: [{ name: 'id', type: 'nowhere', key: true }] }
    ]
  };
  assert.equal(classifyModel(domain.models[0]), 'entity', 'a model as it is written does not tell');
  assert.deepEqual(classifyModels(domain), ['value', 'configuration', 'entity'], 'a type that is missing stops nothing');
  assert.deepEqual(classifyModels({ name: 'Empty' }), []);
});

test('locateErrors: the errors of a domain with the place of each', () => {
  const domain = {
    name: 'Shop',
    scopes: [{ name: 'sales' }, { name: 'sales' }],
    models: [
      { name: 'Order', properties: [{ name: 'id', type: 'String', key: true }] },
      {
        name: 'Order',
        scope: 'stock',
        properties: [{ name: 'id', type: 'String', key: true }, { name: 'total', type: 'String', rules: [{ type: 'positive' }] }, { name: 'total', type: 'ghost' }],
        mapsFrom: [{ name: 'A', fields: ['id'] }, { name: 'B', fields: ['nope'] }]
      }
    ]
  };
  const located = locateErrors(domain);
  assert.deepEqual(located.map(({ message, wording, ...error }) => error), [
    { field: 'scopes[sales]', rule: 'duplicateScope', scope: 1 },
    { field: 'total', rule: 'ruleType', model: 1, property: 1 },
    { field: 'total', rule: 'duplicateProperty', model: 1, property: 2 },
    { field: 'mapsFrom.B', rule: 'unknownMappingTarget', model: 1, mapping: 1 },
    { field: 'Order', rule: 'duplicateModel', model: 1 },
    { field: 'Order', rule: 'unknownScope', model: 1 },
    { field: 'Order.total', rule: 'unknownFieldType', model: 1, property: 2 }
  ], 'two models and two properties of one name are told apart');
  assert.deepEqual(validateDomain(domain).errors, located.map(({ field, rule, message, wording }) => ({ field, rule, message, wording })), 'validateDomain reports the same errors');
});
