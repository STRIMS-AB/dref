import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDomain } from '@dref/validator';
import { FIELD_TYPES, TRANSFORM_OPTIONS, optionsFor } from '../dist/index.js';

const immutable = [{ type: 'immutable' }];

/** A parameter of each shape the editor makes. */
const PARAMS = { number: 2, integer: 2, range: { min: 1, max: 5 }, string: 'a', 'string-list': ['a', 'b'] };

const domainWith = (property, extra = []) => ({
  name: 'D',
  models: [
    { name: 'Place', properties: [{ name: 'city', type: 'String', rules: immutable }] },
    { name: 'M', properties: [{ name: 'id', type: 'String', key: true }, ...extra, { name: 'p', ...property }] },
  ],
});

test('catalog: every rule the designer offers is one the property can have', () => {
  for (const type of [...FIELD_TYPES, '@Place', '#Place']) {
    for (const list of [false, true]) {
      // A reference is checked as the key it refers to
      const options = optionsFor(type === '#Place' ? 'String' : type, list);
      assert.ok(options.some((o) => o.type === 'immutable'), type);
      for (const { type: rule, param, ref } of options) {
        const property = (value) => ({ type, list, rules: [param ? { type: rule, param: value } : { type: rule }] });
        assert.deepEqual(validateDomain(domainWith(property(PARAMS[param]))).errors, [], `${rule} on ${list ? 'a list of ' : ''}${type}`);
        if (!ref) continue;
        const sibling = { name: 'other', type: param === 'string' ? 'String' : 'Number' };
        assert.deepEqual(validateDomain(domainWith(property('$other'), [sibling])).errors, [], `${rule} on ${type}, compared with a sibling`);
      }
    }
  }
});

test('catalog: every transform the designer offers takes its example', () => {
  for (const { type, param, example } of TRANSFORM_OPTIONS) {
    assert.equal(example !== undefined, param !== undefined, type);
    const value = param === 'string' ? example : param && JSON.parse(example);
    const domain = domainWith({ type: 'String' });
    domain.models[1].mapsFrom = [{ name: 'Row', fields: [{ from: 'x', to: 'p', transform: [param ? { type, param: value } : type] }] }];
    assert.deepEqual(validateDomain(domain).errors, [], type);
  }
});
