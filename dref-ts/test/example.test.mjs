import test from 'node:test';
import assert from 'node:assert/strict';
import { exampleInstance, resolveModels, validateInstance } from '../dist/index.js';

/** The example of `name`, and what the validator says of it. */
function checked(domain, name) {
  const record = exampleInstance(domain, name);
  const model = resolveModels(domain).find((m) => m.name === name);
  return { record, result: validateInstance(record, model, undefined, domain.defaults?.formats) };
}

const shop = {
  name: 'Shop',
  defaults: {
    fields: {
      customerId: { type: 'String', rules: [{ type: 'pattern', param: '^cus_[a-z0-9]{4,24}$' }] },
      sku: { type: 'String', rules: [{ type: 'uppercase' }, { type: 'startsWith', param: 'SKU-' }, { type: 'length', param: 10 }] },
      tags: { type: 'String', list: true, rules: [{ type: 'lowercase' }, { type: 'maxLength', param: 12 }] },
    },
  },
  models: [
    { name: 'Customer', properties: [
      { name: 'id', type: 'customerId', key: true, required: true },
      { name: 'email', type: 'String', required: true, rules: [{ type: 'email' }] },
      { name: 'website', type: 'String', rules: [{ type: 'url' }] },
      { name: 'language', type: 'String', rules: [{ type: 'languageCode' }] },
      { name: 'token', type: 'String', rules: [{ type: 'uuid' }] },
      { name: 'status', type: 'String', rules: [{ type: 'enum', param: ['active', 'blocked'] }] },
      { name: 'nickname', type: 'String', rules: [{ type: 'minLength', param: 12 }, { type: 'trimmed' }, { type: 'notEmpty' }] },
      { name: 'country', type: 'String', rules: [{ type: 'length', param: 2 }, { type: 'uppercase' }] },
      { name: 'newsletter', type: 'Boolean', rules: [{ type: 'isFalse' }] },
    ] },
    { name: 'Order', properties: [
      { name: 'number', type: 'String', key: true, required: true, rules: [{ type: 'pattern', param: '^(?:ORD|RET)-\\d{4}-[A-F0-9]{6}$' }] },
      { name: 'customer', type: '#Customer', required: true },
      { name: 'lines', type: 'sku', list: true, rules: [{ type: 'range', param: { min: 2, max: 5 } }, { type: 'unique' }] },
      { name: 'labels', type: 'tags' },
      { name: 'quantity', type: 'Integer', rules: [{ type: 'positive' }, { type: 'lessThanOrEqual', param: 99 }] },
      { name: 'amountCents', type: 'Integer', rules: [{ type: 'greaterThanOrEqual', param: 100 }, { type: 'multipleOf', param: 5 }] },
      { name: 'discount', type: 'Number', rules: [{ type: 'greaterThan', param: 0 }, { type: 'lessThan', param: 1 }, { type: 'precision', param: 2 }] },
      { name: 'weightKg', type: 'Number', rules: [{ type: 'negative' }] },
      { name: 'ratings', type: 'Integer', list: true, rules: [{ type: 'unique' }, { type: 'range', param: { min: 3 } }] },
      { name: 'placedOn', type: 'Date' },
      { name: 'placedAt', type: 'DateTime' },
      { name: 'opens', type: 'Time' },
      { name: 'minimum', type: 'Integer', rules: [{ type: 'positive' }] },
      { name: 'maximum', type: 'Integer', rules: [{ type: 'greaterThan', param: '$minimum' }] },
    ] },
  ],
};

test('example: a record of each model follows its types, field types and rules', () => {
  for (const name of ['Customer', 'Order']) {
    const { record, result } = checked(shop, name);
    assert.deepEqual(result.errors, [], `${name}: ${JSON.stringify(record)}`);
    assert.deepEqual(result.warnings, []);
  }
  const customer = exampleInstance(shop, 'Customer');
  assert.deepEqual(Object.keys(customer), ['id', 'email', 'website', 'language', 'token', 'status', 'nickname', 'country', 'newsletter'], 'in the model\'s own order');
  assert.match(customer.id, /^cus_[a-z0-9]{4,24}$/);
  assert.equal(customer.status, 'active', 'the first value an enum allows');
  assert.equal(customer.country, 'SE', 'a name says what a free text holds');
  assert.equal(customer.newsletter, false);

  const order = exampleInstance(shop, 'Order');
  assert.equal(order.customer, customer.id, 'a reference holds the example of the key it refers to');
  assert.match(order.number, /^ORD-\d{4}-[A-F0-9]{6}$/, 'the first alternative of a group');
  assert.equal(order.lines.length, 2, 'as many items as the range asks for');
  assert.equal(new Set(order.lines).size, 2, 'unique items differ');
  for (const line of order.lines) assert.match(line, /^SKU-.{6}$/);
  assert.equal(new Set(order.ratings).size, 3);
  assert.ok(order.maximum > order.minimum, 'a rule that names a sibling follows the sibling\'s example');
  assert.equal(order.amountCents % 5, 0);
});

test('example: the same domain gives the same record, and dates follow the domain\'s formats', () => {
  assert.deepEqual(exampleInstance(shop, 'Order'), exampleInstance(shop, 'Order'));
  const order = exampleInstance(shop, 'Order');
  assert.equal(order.placedOn, '2026-01-15');
  assert.equal(order.placedAt, '2026-01-15T09:30:00Z');
  assert.equal(order.opens, '09:30:00');

  // `after` and `before` compare ISO 8601 values: a later day is only told apart in that form
  const dated = (formats, until = []) => ({ name: 'D', defaults: { formats }, models: [{ name: 'Visit', properties: [
    { name: 'id', type: 'String', key: true }, { name: 'day', type: 'Date' }, { name: 'at', type: 'DateTime' }, { name: 'opens', type: 'Time' },
    ...until] }] });
  const until = [{ name: 'until', type: 'Date', rules: [{ type: 'after', param: '$day' }] }];
  const local = checked(dated({ date: 'DD/MM/YYYY', time: 'HH:mm', dateTime: 'YYYY-MM-DD HH:mm:ss' }), 'Visit');
  assert.equal(exampleInstance(dated({ date: 'DD/MM/YYYY' }, until), 'Visit').until, '16/01/2026', 'a bound is read in the property\'s own format');
  assert.equal(local.record.day, '15/01/2026');
  assert.equal(local.record.opens, '09:30');
  assert.equal(local.record.at, '2026-01-15 09:30:00');
  assert.deepEqual(local.result.errors, []);
  const epoch = checked(dated({ dateTime: 'epochMillis', date: 'iso8601' }, until), 'Visit');
  assert.equal(epoch.record.at, Date.UTC(2026, 0, 15, 9, 30, 0));
  assert.equal(epoch.record.day, '2026-01-15');
  assert.equal(epoch.record.until, '2026-01-16', 'after its sibling');
  assert.deepEqual(epoch.result.errors, []);
  assert.equal(checked(dated({ dateTime: 'epoch' }), 'Visit').record.at, Date.UTC(2026, 0, 15, 9, 30, 0) / 1000);
});

test('example: a time goes past its bound', () => {
  const opens = (type, param) => exampleInstance({ name: 'D', models: [{ name: 'Shop', properties: [
    { name: 'id', type: 'String', key: true }, { name: 'opens', type: 'Time', rules: [{ type, param }] }] }] }, 'Shop').opens;
  assert.equal(opens('after', '06:00:00'), '09:30:00', 'the plain example, when it does');
  assert.equal(opens('after', '23:30:00'), '23:31:00');
  assert.equal(opens('before', '08:00:00'), '07:59:00');
});

test('example: patterns the sampler reads, and the ones it leaves to the validator', () => {
  const one = (pattern) => exampleInstance({ name: 'P', models: [{ name: 'M', properties: [
    { name: 'v', type: 'String', rules: [{ type: 'pattern', param: pattern }] }] }] }, 'M').v;
  for (const pattern of ['^[A-Z]{2}\\d{2}[A-Z0-9]{4}\\d{7}$', '^\\+?[1-9]\\d{6,14}$', '^[^@\\s]+@[^@\\s]+\\.[a-z]{2,}$', '^(yes|no)$',
    '^v\\d+\\.\\d+(?:-(?:alpha|beta))?$', '^[\\w.-]+$', '^.{3}$', '^a{2,}b*c?$', '^[\\]x]$', '^\\{id\\}$', 'cus_', '^(ab){3}$']) {
    assert.match(one(pattern), new RegExp(pattern), pattern);
  }
  // Not read: a lookahead, a back-reference, a Unicode class. A text is still given; the validator says what is wrong
  for (const pattern of ['^(?=.*\\d)[a-z0-9]{8}$', '^(a)\\1$', '^\\p{L}+$']) assert.equal(one(pattern), 'example', pattern);
  assert.equal(one('('), 'example', 'not a regular expression at all');
});

test('example: an unknown model or field type is an error, as for the models themselves', () => {
  assert.throws(() => exampleInstance(shop, 'Ghost'), /Unknown model: 'Ghost'/);
  assert.throws(() => exampleInstance({ name: 'X', models: [{ name: 'M', properties: [{ name: 'a', type: 'nope' }] }] }, 'M'), /Unknown field type: 'nope'/);
  assert.deepEqual(exampleInstance({ name: 'X', models: [{ name: 'Empty', properties: [] }] }, 'Empty'), {});
});
