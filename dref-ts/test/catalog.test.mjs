import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { RULE_CATALOG, describeParam, describeRule } from '../dist/index.js';

test('catalog: every rule has a name and a sentence, with its parameter in place', () => {
  assert.equal(describeRule('minLength', 12), 'Requires text to be at least 12 characters.');
  assert.equal(describeRule('minLength'), 'Requires text to be at least … characters.');
  assert.equal(describeRule('enum', ['active', 'blocked']), 'Restricts the value to a predefined list of allowed strings: active, blocked.');
  assert.equal(describeRule('range', { min: 2, max: 5 }), 'Restricts the number of items in a list to the range 2 to 5.');
  assert.equal(describeRule('range', { min: 1 }), 'Restricts the number of items in a list to the range 1 or more.');
  assert.equal(describeRule('greaterThan', '$minimum'), 'Requires the number to be strictly greater than the value of minimum.');
  assert.equal(describeRule('email'), 'Requires a valid email address format.');
  assert.equal(describeRule('immutable'), 'Marks a value that is written once and not changed afterwards.');
  assert.equal(describeRule('noSuchRule'), undefined);
  assert.equal(describeRule('toString'), undefined, 'a name every object has is not a rule');
  assert.equal(describeParam({ max: 3 }), '3 or fewer');
  for (const [code, info] of Object.entries(RULE_CATALOG)) {
    assert.ok(info.name && /[.!]$/.test(info.description), `${code} has a name and a whole sentence`);
  }
});

// regl's own file, when regl is checked out beside dref: the words here are its words
const REGL = new URL('../../../regl/regl-spec/catalog.json', import.meta.url);
test('catalog: the same rules, names and sentences as regl\'s catalogue', { skip: existsSync(REGL) ? false : 'regl is not checked out beside dref' }, () => {
  const regl = JSON.parse(readFileSync(REGL, 'utf8'));
  const ours = { ...RULE_CATALOG };
  delete ours.immutable;
  assert.deepEqual(ours, Object.fromEntries(regl.map((r) => [r.id, { name: r.name, description: r.description }])));
});
