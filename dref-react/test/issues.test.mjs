import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateDomain } from '@dref/validator';
import { indexIssues } from '../dist/index.js';

// Domains with every error there is: the cases that every implementation of DRef answers the same way.
// A chain is a short form of a domain that is large, not of one with other errors.
const { cases } = JSON.parse(readFileSync(new URL('../../dref-spec/conformance/domains.json', import.meta.url), 'utf8'));
const domains = cases.filter((c) => !c.domain.chain);

/** The issue lists of the panels, one after the other: what the designer shows of the domain. */
const shown = (index) => [index.domain, ...index.byScope.values(), ...index.byModel.values()].flat();

test('issues: every error of a domain is shown once, where it is', () => {
  const rules = new Set();
  for (const { name, domain } of domains) {
    const { errors } = validateDomain(domain);
    const index = indexIssues(domain);
    assert.deepEqual(index.all.map(({ field, rule, message, wording }) => ({ field, rule, message, wording })), errors, name);
    assert.equal(shown(index).length, errors.length, name);
    for (const { target, field, rule } of index.all) {
      rules.add(rule);
      const model = target.kind === 'model' ? domain.models[target.index] : undefined;
      if (rule === 'shape') assert.equal(target.kind, 'domain', name); // Such a document is not opened: Apply says why
      else if (target.kind === 'domain') assert.match(field, /^(name|domain|extensions|defaults\..+)$/, name);
      if (target.kind === 'scope') assert.equal(field, `scopes[${domain.scopes[target.index].name}]`, name);
      if (target.mapping !== undefined) assert.ok(model.mapsFrom[target.mapping], name);
      if (target.property !== undefined) assert.ok(field === target.property || field === `${model.name}.${target.property}`, `${name}: ${field}`);
      if (model && field.startsWith(`${model.name}.`)) assert.equal(target.property, field.slice(model.name.length + 1), name);
    }
  }
  assert.ok(rules.size >= 25, `the cases have only ${rules.size} kinds of error`);
});

test('issues: two unnamed mappings each have their own', () => {
  const index = indexIssues({
    name: 'D',
    models: [{ name: 'M', properties: [{ name: 'id', type: 'String', key: true }], mapsFrom: [{ name: '', fields: ['id'] }, { name: '', fields: ['id'] }] }],
  });
  assert.deepEqual(index.byModel.get(0).map((i) => i.target.mapping), [0, 1]);
});

test("issues: what a host's validator adds is on the domain, and what DRef says too is there once", () => {
  const domain = { name: 'D', models: [{ name: 'M', scope: 'gone', properties: [{ name: 'id', type: 'String', key: true }] }] };
  const own = { field: 'M', rule: 'owner', message: 'Every model needs an owner.' };
  const late = { field: 'M', rule: 'review', message: 'Not reviewed yet.' };
  const index = indexIssues(domain, { isValid: false, errors: [...validateDomain(domain).errors, own], warnings: [late, late] });
  assert.deepEqual(index.all.map((i) => `${i.severity} ${i.rule} ${i.target.kind}`), ['error unknownScope model', 'error owner domain', 'warning review domain']);
});
