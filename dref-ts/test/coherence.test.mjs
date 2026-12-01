import test from 'node:test';
import assert from 'node:assert/strict';
import { applyFieldType, coherenceHints, fromDocument, toDocument, validateDomain } from '../dist/index.js';

const key = { name: 'id', type: 'String', key: true, required: true };
const about = (hints, model, property) => hints.filter((h) => h.model === model && h.property === property);

test('coherence: a domain whose models agree gets no hint', () => {
  const doc = { name: 'Shop', defaults: { fields: { customerId: { type: 'String', rules: [{ type: 'pattern', param: '^cus_[a-z0-9]{4,24}$' }] } } }, models: [
    { name: 'Customer', properties: [{ name: 'id', type: 'customerId', key: true }, { name: 'status', type: 'String' }, { name: 'email', type: 'String', rules: [{ type: 'email' }] }] },
    // Each model names its own records its own way: two keys are never compared
    { name: 'Order', properties: [{ name: 'id', type: 'Integer', key: true }, { name: 'status', type: 'String' }, { name: 'customer', type: '#Customer' }] },
    // A reference agrees with the key it refers to
    { name: 'Screening', properties: [key, { name: 'customer', type: '#Customer' }, { name: 'email', type: 'String', rules: [{ type: 'email' }] }] },
  ] };
  assert.deepEqual(coherenceHints(doc), [], 'one plain rule on two properties is not worth a field type');
});

test('coherence: the same name with another type', () => {
  const doc = { name: 'Shop', models: [
    { name: 'Order', properties: [key, { name: 'customerId', type: 'Integer' }, { name: 'tags', type: 'String', list: true }] },
    { name: 'Invoice', properties: [key, { name: 'customerId', type: 'String' }, { name: 'tags', type: 'String' }] },
    { name: 'Refund', properties: [key, { name: 'customerId', type: 'String' }] },
  ] };
  const hints = coherenceHints(doc);
  // One disagreement after the other, each with the models it is in
  assert.deepEqual(hints.map((h) => `${h.model}.${h.property} ${h.rule}`), ['Order.customerId sameNameType', 'Invoice.customerId sameNameType',
    'Refund.customerId sameNameType', 'Order.tags sameNameType', 'Invoice.tags sameNameType']);
  assert.equal(about(hints, 'Order', 'customerId')[0].message, "'customerId' is an Integer here, a String in Invoice, Refund.");
  assert.equal(about(hints, 'Invoice', 'customerId')[0].message, "'customerId' is a String here, an Integer in Order.");
  assert.equal(about(hints, 'Invoice', 'tags')[0].message, "'tags' is a String here, a String list in Order.");
  assert.deepEqual(about(hints, 'Refund', 'customerId')[0].others, [{ model: 'Order', property: 'customerId' }]);
  assert.equal(hints.some((h) => h.fieldType), false, 'no one definition fits two types');
});

test('coherence: checked in one model and not in another, and the field type that settles it', () => {
  const doc = { name: 'Shop', models: [
    { name: 'Customer', properties: [key, { name: 'email', type: 'String', required: true, rules: [{ type: 'email' }, { type: 'lowercase' }, { type: 'immutable' }] }] },
    { name: 'Supplier', properties: [key, { name: 'email', type: 'String' }] },
    { name: 'Lead', properties: [key, { name: 'email', type: 'String', rules: [{ type: 'lowercase' }, { type: 'email' }] }] },
  ] };
  const hints = coherenceHints(doc);
  const supplier = about(hints, 'Supplier', 'email');
  assert.deepEqual(supplier.map((h) => h.rule), ['sameNameRules']);
  assert.equal(supplier[0].message, "'email' has no rules here; in Customer it is checked (email, lowercase).");
  assert.deepEqual(supplier[0].fieldType, {
    name: 'email',
    definition: { type: 'String', rules: [{ type: 'email' }, { type: 'lowercase' }] },
    members: [{ model: 'Customer', property: 'email' }, { model: 'Supplier', property: 'email' }, { model: 'Lead', property: 'email' }],
  }, 'the same rules in another order are the same rules; immutable is a marker, not a rule');
  // Customer and Lead also write the same rules twice
  assert.deepEqual(about(hints, 'Customer', 'email').map((h) => h.rule), ['repeatedRules']);
  assert.equal(about(hints, 'Customer', 'email')[0].message, "The rules of 'email' (email, lowercase) are also on Lead.email.");
  assert.equal(about(hints, 'Customer', 'email')[0].fieldType.name, 'email', 'one definition keeps one name across hints');

  // Following the hint: one field type, every member uses it, the rules it carries leave the properties
  const after = toDocument(applyFieldType(fromDocument(doc), supplier[0].fieldType));
  assert.deepEqual(after.defaults.fields.email, { type: 'String', rules: [{ type: 'email' }, { type: 'lowercase' }] });
  const email = (model) => after.models.find((m) => m.name === model).properties.find((p) => p.name === 'email');
  assert.equal(email('Supplier').type, 'email');
  assert.equal(email('Lead').type, 'email');
  assert.deepEqual((email('Lead').rules ?? []), []);
  assert.deepEqual(email('Customer').rules, [{ type: 'immutable' }], 'what the field type does not carry stays');
  assert.equal(email('Customer').required, true);
  assert.equal(validateDomain(after).isValid, true);
  assert.deepEqual(coherenceHints(after), [], 'and the hints are gone');
});

test('coherence: an existing field type or a reference is offered as it is', () => {
  const doc = { name: 'Shop', defaults: { fields: { emailAddress: { type: 'String', rules: [{ type: 'email' }] } } }, models: [
    { name: 'Customer', properties: [{ name: 'id', type: 'String', key: true, rules: [{ type: 'startsWith', param: 'cus_' }] }, { name: 'email', type: 'emailAddress' }] },
    { name: 'Order', properties: [key, { name: 'customer', type: '#Customer' }, { name: 'email', type: 'String' }] },
    { name: 'Refund', properties: [key, { name: 'customer', type: 'String' }] },
  ] };
  const hints = coherenceHints(doc);
  assert.deepEqual(hints.map((h) => `${h.model}.${h.property} ${h.rule}`), ['Order.email sameNameRules', 'Refund.customer sameNameRules']);
  assert.equal(hints[0].message, "'email' has no rules here; in Customer it is an emailAddress.");
  assert.deepEqual(hints[0].fieldType, { name: 'emailAddress', members: [{ model: 'Order', property: 'email' }] });
  assert.equal(hints[1].message, "'customer' has no rules here; in Order it is a reference to Customer.");
  assert.deepEqual(hints[1].fieldType, { name: '#Customer', members: [{ model: 'Refund', property: 'customer' }] });
  const after = toDocument(applyFieldType(applyFieldType(fromDocument(doc), hints[0].fieldType), hints[1].fieldType));
  assert.equal(after.models[1].properties[2].type, 'emailAddress');
  assert.equal(after.models[2].properties[1].type, '#Customer');
  assert.deepEqual(coherenceHints(after), []);
});

test('coherence: the same rules on several properties, whatever they are called', () => {
  const amount = [{ type: 'positive' }, { type: 'precision', param: 2 }];
  const doc = { name: 'Shop', defaults: { fields: { total: { type: 'String' } } }, models: [
    { name: 'Order', properties: [key, { name: 'total', type: 'Number', rules: amount }, { name: 'country', type: 'String', rules: [{ type: 'pattern', param: '^[A-Z]{2}$' }] },
      { name: 'shipTo', type: 'String', rules: [{ type: 'pattern', param: '^[A-Z]{2}$' }] }, { name: 'note', type: 'String', rules: [{ type: 'notEmpty' }] }] },
    { name: 'Invoice', properties: [key, { name: 'due', type: 'Number', rules: [...amount].reverse() }, { name: 'memo', type: 'String', rules: [{ type: 'notEmpty' }] }] },
  ] };
  const hints = coherenceHints(doc);
  assert.deepEqual(hints.map((h) => `${h.model}.${h.property} ${h.rule}`), ['Order.total repeatedRules', 'Invoice.due repeatedRules',
    'Order.country repeatedRules', 'Order.shipTo repeatedRules']);
  assert.equal(hints[0].fieldType.name, 'totalType', 'a name that is taken is passed over');
  assert.deepEqual(hints[0].fieldType.members, [{ model: 'Order', property: 'total' }, { model: 'Invoice', property: 'due' }]);
  assert.equal(hints[2].message, "The rules of 'country' (pattern) are also on Order.shipTo.");
  assert.equal(hints[2].fieldType.name, 'country');
});

test('coherence: a domain that does not resolve gives no hint; its errors come first', () => {
  assert.deepEqual(coherenceHints({ name: 'X', models: [{ name: 'A', properties: [{ name: 'a', type: 'nope' }] }, { name: 'B', properties: [{ name: 'a', type: 'String' }] }] }), []);
  assert.deepEqual(coherenceHints({ name: 'X' }), []);
});
