import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { createDraft, addScope, addModel, addProperty, addRule, addMapping, addMappingField, RULE_CATALOG, SAMPLE_DOMAINS, STARTER_FIELD_TYPES } from '@dref/validator';
import {
  DEFAULT_LABELS, FIELD_TYPES, MODEL_AUTHORITIES, TRANSFORM_OPTIONS,
  DomainComposer, useDomainComposer, parseDomainJson, indexIssues, registerLocale,
} from '../dist/index.js';

test('react: composer renders an imported document with live validation', () => {
  const doc = {
    name: 'Inventory',
    version: '1.0.0',
    description: 'Stock tracking',
    scopes: [{ name: 'core' }],
    models: [
      {
        name: 'Item',
        scope: 'core',
        authority: 'internal',
        properties: [
          { name: 'id', type: 'String', required: true, key: true },
          { name: 'sku', type: 'String', rules: [{ type: 'startsWith', param: 'itm_' }] },
        ],
        mapsFrom: [{ name: 'Legacy Item', provider: 'ERP', fields: [{ from: 'old_id', to: 'id' }] }],
      },
    ],
  };
  const html = renderToString(React.createElement(DomainComposer, { initial: doc }));
  assert.match(html, /Inventory/);
  assert.match(html, /Item/);
  assert.match(html, /Rules: sku/); // rule indicator on the row (tooltip on hover)
  assert.match(html, /Legacy Item/);
  assert.match(html, /old_id/);
  assert.match(html, /ERP/);
  assert.match(html, /Valid/);
  assert.match(html, /<input/i);
  assert.match(html, />JSON</);
});

test('react: JSON tab renders the generated document', () => {
  const doc = { name: 'Inv', scopes: [], models: [{ name: 'Item', properties: [{ name: 'id', type: 'String', key: true }] }] };
  const html = renderToString(React.createElement(DomainComposer, { initial: doc, editable: false, defaultTab: 'json' }));
  assert.match(html, /Generated JSON/);
  assert.match(html, /&quot;Item&quot;/);
});

test('react: parseDomainJson accepts documents and rejects junk', () => {
  assert.equal(parseDomainJson('{"name":"A","models":[]}').ok, true);
  assert.equal(parseDomainJson('{"domain":{"name":"A"}}').document.name, 'A');
  assert.equal(parseDomainJson('[1]').ok, false);
  assert.equal(parseDomainJson('{oops').ok, false);
  assert.ok(parseDomainJson('{oops').error);
  const withRules = (rules) => JSON.stringify({ name: 'A', models: [{ name: 'M', properties: [{ name: 'id', type: 'String', rules }] }] });
  assert.equal(parseDomainJson(withRules('email')).error, 'models[0].properties[0].rules: Expected a list, got string.');
  assert.equal(parseDomainJson(withRules([{ type: 'email' }])).ok, true);
  assert.equal(parseDomainJson('{"name":"A","models":{}}').error, 'models: Expected a list, got object.');
});

test('react: issues are attributed to models and properties', () => {
  const doc = {
    name: 'D',
    models: [
      { name: 'Good', properties: [{ name: 'id', type: 'String', key: true }] },
      { name: 'bad', scope: 'nope', properties: [{ name: 'x', type: 'Unknown', key: true }] },
    ],
  };
  const idx = indexIssues(doc);
  assert.equal(idx.byModel.get(0), undefined);
  const bad = idx.byModel.get(1);
  assert.ok(bad.some((i) => i.rule === 'unknownScope'));
  assert.ok(bad.some((i) => i.rule === 'unknownFieldType' && i.target.property === 'x'));
  assert.ok(bad.some((i) => i.rule === 'pattern' && i.target.property === undefined));
});

test('react: multiple invalid scopes are each attributed to their own scope index', () => {
  const doc = {
    name: 'Shop',
    scopes: [
      { name: 'Payments' },
      { name: 'Checkout' },
      { name: 'Fraud' },
      { name: 'Settlement' },
    ],
    models: [],
  };
  const idx = indexIssues(doc);
  assert.equal(idx.byScope.get(0)?.length, 1);
  assert.equal(idx.byScope.get(0)?.[0].target.index, 0);
  assert.equal(idx.byScope.get(1)?.length, 1);
  assert.equal(idx.byScope.get(1)?.[0].target.index, 1);
  assert.equal(idx.byScope.get(2)?.length, 1);
  assert.equal(idx.byScope.get(2)?.[0].target.index, 2);
  assert.equal(idx.byScope.get(3)?.length, 1);
  assert.equal(idx.byScope.get(3)?.[0].target.index, 3);
});

test('react: a document whose scope has no name opens, and the scope says what is wrong', () => {
  const doc = {
    name: 'Shop',
    scopes: [{ description: 'Still to be named' }, { name: 'sales' }],
    models: [{ name: 'Item', properties: [{ name: 'id', type: 'String', key: true }] }],
  };
  const show = (props) => renderToString(React.createElement(DomainComposer, { initial: doc, ...props }));
  assert.match(show({}), /Item/);
  const scope = show({ initialSelection: { kind: 'scope', index: 0 } });
  assert.match(scope, /<h3[^>]*>Untitled<\/h3>/);
  assert.match(scope, /Each scope must have a lowercase kebab-case name/);
});

test('react: read-only mode renders values without inputs', () => {
  const draft = createDraft({ name: 'Identity' });
  const d2 = addScope(draft, { name: 'core' });
  const d3 = addModel(d2, { name: 'User', scope: 'core', authority: 'external' });
  const d4 = addProperty(d3, 0, { name: 'email', type: 'String', required: true });
  const d5 = addRule(d4, 0, 0, { type: 'email' });
  const d6 = addMapping(d5, 0, { name: 'From CRM' });
  const d7 = addMappingField(d6, 0, 0, { from: 'contact_email', to: 'email' });

  const html = renderToString(React.createElement(DomainComposer, { initial: d7, editable: false, showPreview: false }));
  assert.doesNotMatch(html, /<input/i);
  assert.doesNotMatch(html, /<select/i);
  assert.match(html, /Identity/);
  assert.match(html, /User/);
  assert.match(html, /email/);
  assert.match(html, /contact_email/);
  assert.match(html, /Read-only view/);
});

test('react: headless hook reports invalid status for a keyless entity', () => {
  let draft = createDraft({ name: 'Bad' });
  draft = addModel(draft, { name: 'Thing' });
  draft = addProperty(draft, 0, { name: 'label', type: 'String' });

  function Probe() {
    const composer = useDomainComposer({ initial: draft });
    return React.createElement('div', null, `${composer.status}|${composer.result.errors.length}`);
  }

  const html = renderToString(React.createElement(Probe));
  assert.match(html, /invalid\|1/);
});

test('react: empty composer starts editable and serializes an empty valid domain', () => {
  function Probe() {
    const composer = useDomainComposer();
    return React.createElement('div', null, `${composer.document.name.length}|${composer.status}`);
  }
  const html = renderToString(React.createElement(Probe));
  assert.match(html, /0\|invalid/);
});

test('react: property type editor offers cross-model references and validates them', () => {
  const doc = {
    name: 'Shop',
    models: [
      { name: 'Customer', properties: [{ name: 'id', type: 'String', required: true, key: true }] },
      {
        name: 'Order',
        properties: [
          { name: 'id', type: 'String', required: true, key: true },
          { name: 'customerId', type: '#Customer', required: true },
        ],
      },
    ],
  };
  const html = renderToString(React.createElement(DomainComposer, { initial: doc }));
  assert.match(html, /<option value="#Customer" title="A reference: the key of Customer, with its type and rules\.">/, 'each type says what it holds');
  assert.match(html, /Model references/);
  assert.doesNotMatch(html, /unknownModelReference/);
  assert.match(html, /Valid/);
});

test('react: an undeclared model reference is reported as an issue', () => {
  const doc = {
    name: 'Bad',
    models: [{ name: 'Order', properties: [{ name: 'id', type: 'String', key: true }, { name: 'customerId', type: '#Nope' }] }],
  };
  const idx = indexIssues(doc);
  const issues = idx.byModel.get(0) ?? [];
  assert.ok(issues.some((i) => i.rule === 'unknownModelReference' && i.target.property === 'customerId'));
});
test('react: a host that fixes the formats hides them in the domain settings', () => {
  const doc = { name: 'Inv', scopes: [], models: [] };
  const shown = renderToString(React.createElement(DomainComposer, { initial: doc, initialSelection: { kind: 'domain' } }));
  assert.match(shown, /Default formats/);
  const hidden = renderToString(React.createElement(DomainComposer, { initial: doc, initialSelection: { kind: 'domain' }, showFormats: false }));
  assert.doesNotMatch(hidden, /Default formats/);
  assert.match(hidden, /Field types|field types/i);
});

test('react: a model offers a record to try, and a read-only document shows it', () => {
  const doc = {
    name: 'Inventory', scopes: [],
    models: [{ name: 'Item', properties: [
      { name: 'id', type: 'String', required: true, key: true, rules: [{ type: 'pattern', param: '^itm_[a-z0-9]{6}$' }] },
      { name: 'quantity', type: 'Integer', rules: [{ type: 'positive' }] },
    ] }],
  };
  const editing = renderToString(React.createElement(DomainComposer, { initial: doc }));
  assert.match(editing, /role="tab"[^>]*>Try</, 'a tab beside Fields and Mappings');
  assert.doesNotMatch(editing, /<h4>Try a record<\/h4>/, 'made when the tab is opened');
  const reading = renderToString(React.createElement(DomainComposer, { initial: doc, editable: false }));
  assert.match(reading, /<h4>Try a record<\/h4>/);
  assert.match(reading, /itm_abcdef/, 'the example follows the pattern of the key');
  assert.match(reading, /This record is valid\./);
  const mappings = renderToString(React.createElement(DomainComposer, { initial: doc, mode: 'mappings' }));
  assert.doesNotMatch(mappings, />Try</, 'the mapping console is about mappings only');
});

test('react: hints where the models disagree, and a host that turns them off', () => {
  const doc = {
    name: 'Shop', scopes: [],
    models: [
      { name: 'Supplier', properties: [{ name: 'id', type: 'String', key: true }, { name: 'email', type: 'String' }] },
      { name: 'Customer', properties: [{ name: 'id', type: 'String', key: true }, { name: 'email', type: 'String', rules: [{ type: 'email' }, { type: 'lowercase' }] }] },
    ],
  };
  const model = renderToString(React.createElement(DomainComposer, { initial: doc }));
  assert.match(model, /has no rules here; in Customer it is checked \(email, lowercase\)\./);
  assert.match(model, />Make field type email</);
  assert.match(model, /data-status="valid"/, 'a hint is not an issue: the domain is valid');
  const settings = renderToString(React.createElement(DomainComposer, { initial: doc, initialSelection: { kind: 'domain' } }));
  assert.match(settings, /<h4>Hints<\/h4>/);
  assert.match(settings, /<code>Supplier\.email<\/code>/, 'the domain lists them all, each with its place');
  for (const off of [{ showHints: false }, { editable: false }, { mode: 'mappings' }]) {
    const html = renderToString(React.createElement(DomainComposer, { initial: doc, ...off }));
    assert.doesNotMatch(html, /has no rules here/, JSON.stringify(off));
  }
});

test('react: every choice says what it means: rules, authority, types', () => {
  const doc = {
    name: 'Shop', scopes: [],
    defaults: { fields: { customerId: { type: 'String', rules: [{ type: 'pattern', param: '^cus_' }, { type: 'maxLength', param: 28 }] } } },
    models: [{ name: 'Customer', authority: 'external', properties: [
      { name: 'id', type: 'customerId', key: true, required: true },
      { name: 'nickname', type: 'String', rules: [{ type: 'minLength', param: 3 }, { type: 'trimmed' }] },
      { name: 'seen', type: 'DateTime' },
    ] }],
  };
  // Reading: a field type's rule chips carry their sentences, with the value in place
  const reading = renderToString(React.createElement(DomainComposer, { initial: doc, editable: false, initialSelection: { kind: 'domain' } }));
  assert.match(reading, /title="Requires text to match the regular expression: \^cus_\."/);
  assert.match(reading, /title="Requires text to be no longer than 28 characters\."/);
  // Editing: a type says what it holds, a field type what it comes down to
  const editing = renderToString(React.createElement(DomainComposer, { initial: doc }));
  assert.match(editing, /<option value="Integer" title="A whole number\.">/);
  assert.match(editing, /<option value="DateTime" title="A moment in time, written as YYYY-MM-DDTHH:mm:ssZ\.">/);
  assert.match(editing, /<option value="customerId" title="A field type of this domain: String, pattern, maxLength\.">/);
  // The domain settings: the rule picker of a field type reads as a glossary
  const settings = renderToString(React.createElement(DomainComposer, { initial: doc, initialSelection: { kind: 'domain' } }));
  assert.match(settings, /<option value="email" title="Requires a valid email address format\.">email — Requires a valid email address format\.<\/option>/);
  assert.match(settings, /minLength — Requires text to be at least … characters\./);
  assert.match(settings, /immutable — Marks a value that is written once and not changed afterwards\./);
  assert.doesNotMatch(settings, /<option value="pattern"/, 'a rule the field type has already is not offered again');
  // A host's own words for a rule replace the catalogue's
  const own = renderToString(React.createElement(DomainComposer, { initial: doc, initialSelection: { kind: 'domain' }, labels: { 'rule.email': 'An e-mail address.' } }));
  assert.match(own, /email — An e-mail address\./);
});

test('react: ready-made field types are offered in the domain settings, each with what it holds', () => {
  const doc = { name: 'Shop', scopes: [], defaults: { fields: { email: { type: 'String', rules: [{ type: 'email' }] } } },
    models: [{ name: 'Customer', properties: [{ name: 'id', type: 'String', key: true }, { name: 'email', type: 'String' }] }] };
  const settings = renderToString(React.createElement(DomainComposer, { initial: doc, initialSelection: { kind: 'domain' } }));
  assert.match(settings, /aria-label="Add a ready-made type"/);
  assert.match(settings, /<option value="currencyCode" title="A currency as three capital letters \(ISO 4217\): EUR, SEK\.">currencyCode — A currency as three capital letters \(ISO 4217\): EUR, SEK\.<\/option>/);
  assert.match(settings, /amountMinor — An amount of money/);
  assert.doesNotMatch(settings, /<option value="email" title="An e-mail address\."/, 'one the domain has already is not offered');
  assert.match(settings, /is a String here; the domain has a field type email\./, 'and the property that could use it is told so');
  const own = renderToString(React.createElement(DomainComposer, { initial: doc, initialSelection: { kind: 'domain' }, labels: { 'starter.slug': 'A short name for an address.' } }));
  assert.match(own, /slug — A short name for an address\./);
  const reading = renderToString(React.createElement(DomainComposer, { initial: doc, editable: false, initialSelection: { kind: 'domain' } }));
  assert.doesNotMatch(reading, /Add a ready-made type/);
});

test('react: a domain without models offers whole samples to start from', () => {
  const empty = { name: 'Mine', scopes: [{ name: 'default' }], models: [] };
  const html = renderToString(React.createElement(DomainComposer, { initial: empty }));
  assert.match(html, /<h4>Start from a sample<\/h4>/);
  assert.match(html, /<strong>Online shop<\/strong>/);
  assert.match(html, /<strong>Bookings<\/strong>/);
  assert.match(html, /<strong>Support desk<\/strong>/);
  assert.match(html, /Product · Customer · Order · OrderLine/, 'each says which models it brings');
  const own = renderToString(React.createElement(DomainComposer, { initial: empty, labels: { 'sample.shop': 'A shop.' } }));
  assert.match(own, /<span>A shop\.<\/span>/);
  const filled = { name: 'Mine', scopes: [], models: [{ name: 'Item', properties: [{ name: 'id', type: 'String', key: true }] }] };
  for (const props of [{ initial: filled, initialSelection: { kind: 'domain' } }, { initial: empty, showSamples: false }, { initial: empty, editable: false }]) {
    assert.doesNotMatch(renderToString(React.createElement(DomainComposer, props)), /Start from a sample/);
  }
});

test('react: a host\'s own types are offered beside the builtins and checked as known', () => {
  const doc = { name: 'Site', scopes: [], defaults: { fields: { headline: { type: 'Words', rules: [{ type: 'maxLength', param: 80 }] } } },
    models: [{ name: 'Article', properties: [{ name: 'id', type: 'String', key: true }, { name: 'title', type: 'headline' }, { name: 'picture', type: 'Picture' }] }] };
  const extraTypes = [{ name: 'Words', description: 'Words for people.' }, { name: 'Picture', description: 'A picture, by its key.' }];
  // Without them the document names types nobody declares
  assert.match(renderToString(React.createElement(DomainComposer, { initial: doc })), /unknown field type/);
  const html = renderToString(React.createElement(DomainComposer, { initial: doc, extraTypes, labels: { extraTypes: 'Content' } }));
  assert.doesNotMatch(html, /unknown field type/);
  assert.match(html, /Valid/);
  assert.match(html, /<optgroup label="Content"><option value="Words" title="Words for people\.">Words<\/option><option value="Picture" title="A picture, by its key\."/);
  assert.match(html, /<option value="Picture" title="A picture, by its key\." selected="">Picture<\/option>/, 'a property keeps the type by its name');
  // The document itself declares nothing for them
  const json = renderToString(React.createElement(DomainComposer, { initial: doc, extraTypes, defaultTab: 'json' }));
  assert.doesNotMatch(json, /&quot;Picture&quot;: \{/);
  // A field type built on one is checked as its builtin: a String's rules are offered
  const settings = renderToString(React.createElement(DomainComposer, { initial: doc, extraTypes, initialSelection: { kind: 'domain' } }));
  assert.match(settings, /<option value="minLength"/);
  // A field type of the domain cannot take one's name
  const taken = { ...doc, defaults: { fields: { Words: { type: 'String' } } } };
  assert.match(renderToString(React.createElement(DomainComposer, { initial: taken, extraTypes, initialSelection: { kind: 'domain' } })), /identifier, not a builtin/);
});

/** An order that holds an address: once, and as a list. The city's field type makes it immutable. */
const orders = {
  name: 'Orders', scopes: [{ name: 'sales' }],
  defaults: { fields: { cityName: { type: 'String', rules: [{ type: 'immutable' }, { type: 'notEmpty' }] } } },
  models: [
    { name: 'Order', scope: 'sales', display: '{id}, {to.city}', properties: [
      { name: 'id', type: 'String', key: true },
      { name: 'to', type: '@Address', required: true },
      { name: 'stops', type: '@Address', list: true },
    ], mapsFrom: [{ name: 'Checkout', provider: 'Shop', fields: [{ from: 'order_id', to: 'id' }, { from: 'ship_city', to: 'to.city' }] }] },
    { name: 'Address', scope: 'sales', properties: [{ name: 'street', type: 'String', rules: [{ type: 'immutable' }] }, { name: 'city', type: 'cityName' }] },
    { name: 'Colour', scope: 'sales', properties: [{ name: 'code', type: 'String', rules: [{ type: 'immutable' }] }] },
  ],
};
const render = (props) => renderToString(React.createElement(DomainComposer, { initial: orders, ...props }));
const model = (index) => ({ initialSelection: { kind: 'model', index } });

test('react: a property can hold a value model, a field type builds on neither a value nor a reference', () => {
  const order = render();
  assert.match(order, /<option value="@Address" title="A value: Address itself, with its properties\." selected="">/);
  assert.match(order, /<option value="@Colour"/);
  assert.doesNotMatch(order, /<option value="@Order"/, 'an order has a key: it is no value');
  const address = render(model(1));
  assert.match(address, /<option value="@Colour"/);
  assert.doesNotMatch(address, /<option value="@Address"/, 'a value does not hold itself');
  const settings = render({ initialSelection: { kind: 'domain' } });
  assert.match(settings, /value="cityName"/);
  assert.doesNotMatch(settings, /<option value="[#@]/);
});

test('react: a mapping offers the fields inside a value as its target', () => {
  for (const mode of ['full', 'mappings']) {
    const html = render({ mode });
    const [, offered] = html.match(/<datalist[^>]*>((?:<option value="[^"]*"><\/option>)*<option value="to\.city">.*?)<\/datalist>/);
    assert.deepEqual([...offered.matchAll(/value="([^"]*)"/g)].map((m) => m[1]), ['id', 'to', 'to.street', 'to.city', 'stops'], 'a list is filled whole');
    assert.match(html, /value="to\.city"/);
    assert.match(html, /data-status="valid"/);
  }
});

test('react: the settings of a held value leave authority and ephemeral to its holder', () => {
  const settings = (html) => html.slice(html.lastIndexOf('role="tabpanel"'));
  const held = settings(render(model(1)));
  assert.match(held, /The property that holds this value says who may set it and whether it is stored\./);
  assert.doesNotMatch(held, />Authority</);
  assert.doesNotMatch(held, />Ephemeral</);
  for (const index of [0, 2]) {
    const other = settings(render(model(index)));
    assert.match(other, />Authority</, orders.models[index].name);
    assert.match(other, />Ephemeral</, orders.models[index].name);
  }
  // What a document says all the same is shown, to be taken away
  const against = { ...orders, models: orders.models.map((m) => (m.name === 'Address' ? { ...m, authority: 'client' } : m)) };
  const shown = renderToString(React.createElement(DomainComposer, { initial: against, ...model(1) }));
  assert.match(settings(shown), />Authority</);
  assert.match(shown, /embeddedValueAuthority/);
});

test('react: an issue of the domain says where it is', () => {
  const doc = { name: 'D', defaults: { fields: { code: { type: 'String', rules: [{ type: 'minLength' }] } } }, models: [] };
  const html = renderToString(React.createElement(DomainComposer, { initial: doc, initialSelection: { kind: 'domain' } }));
  assert.match(html, /<code>defaults\.fields\.code<\/code><span>Rule &#x27;minLength&#x27; requires an integer parameter, got none\.<\/span>/);
});

test('react: a language is registered once, and what it leaves out reads in English', () => {
  registerLocale('sv', { required: 'Krävs', ephemeral: 'Flyktig' });
  const html = render({ locale: 'sv' });
  assert.match(html, /<th class="dc-center">Krävs</);
  assert.match(html, />Flyktig</);
  assert.match(html, /<th class="dc-center">Key</);
  assert.match(render({ locale: 'sv', labels: { required: 'Måste finnas' } }), /<th class="dc-center">Måste finnas</, "the host's own words come first");
  assert.match(render(), /<th class="dc-center">Required</, 'the other languages are as they were');
});

test('react: every text of the designer is a label', () => {
  const keys = [
    ...Object.keys(DEFAULT_LABELS), ...Object.keys(RULE_CATALOG).map((code) => `rule.${code}`),
    ...STARTER_FIELD_TYPES.map((s) => `starter.${s.name}`), ...SAMPLE_DOMAINS.map((s) => `sample.${s.id}`),
  ];
  const labels = Object.fromEntries(keys.map((key) => [key, `⟦${key}⟧`]));
  // Not texts: what the document says, the codes of DRef, and values that show how one is written
  const codes = new Set([
    ...[...JSON.stringify(orders).matchAll(/[A-Za-z][\w.]*/g)].map((m) => m[0]), ...FIELD_TYPES, ...MODEL_AUTHORITIES, ...TRANSFORM_OPTIONS.map((t) => t.type),
    ...SAMPLE_DOMAINS.flatMap((s) => [s.name, s.document.models.map((m) => m.name).join(' · ')]),
    'entity', 'value', 'EUR', '30d', '1.0.0', 'YYYY-MM-DD', 'HH:mm:ss', 'YYYY-MM-DDTHH:mm:ssZ',
  ]);
  const isText = (said) => /[A-Za-z]{2}/.test(said) && !said.includes('⟦') && !said.split(', ').every((word) => codes.has(word) || /^([#@$]\w+|{[\w.]+})$/.test(word));
  const domain = { initialSelection: { kind: 'domain' } };
  const views = [
    {}, model(1), { initialSelection: { kind: 'scope', index: 0 } }, domain, { ...domain, initial: { name: 'Orders', models: [] } },
    { editable: false }, { mode: 'mappings' }, { mode: 'mappings', editable: false }, { defaultTab: 'json', initial: { name: 'Orders' } },
  ];
  for (const view of views) {
    const html = render({ onSave: () => {}, ...view, labels }).replace(/<style>.*?<\/style>|(?<=<textarea[^>]*>)[^<]*|<!-- -->/gs, '');
    const said = [...html.matchAll(/>([^<>]+)</g), ...html.matchAll(/ (?:title|aria-label|placeholder)="([^"]*)"/g)].map((m) => m[1].trim());
    assert.ok(said.filter((s) => s.includes('⟦')).length > 10, 'the view is rendered');
    assert.deepEqual([...new Set(said.filter(isText))], [], JSON.stringify(view));
  }
});

test('react: errors and hints are in the language of the labels, by their code or their rule', () => {
  const domain = { initialSelection: { kind: 'domain' } };
  const wrong = { name: 'D', defaults: { fields: { code: { type: 'String', rules: [{ type: 'minLength' }, { type: 'nope' }] } } }, models: [] };
  const swedish = { 'message.param.integer': 'Regeln {rule} kräver ett heltal, fick {got}.', 'message.kind.none': 'inget' };
  assert.match(render({ ...domain, initial: wrong, labels: swedish }), /<span>Regeln minLength kräver ett heltal, fick inget\.<\/span>/);
  registerLocale('sv', { 'message.param': 'Fel parameter till {rule}.' });
  assert.match(render({ ...domain, initial: wrong, locale: 'sv' }), /<span>Fel parameter till minLength\.<\/span>/);

  const code = (type) => [{ name: 'id', type: 'String', key: true }, { name: 'code', type }];
  const differ = { name: 'D', models: [{ name: 'A', properties: code('String') }, { name: 'B', properties: code('Integer') }] };
  const html = render({ ...domain, initial: differ, labels: { 'message.sameNameType': '{name}: {type} här, {elsewhere}', 'message.typed.plain': '{type}', 'message.typed.in': '{type} i {models}' } });
  assert.match(html, /code: String här, Integer i B</);
});

test('react: what a host says itself stays as it says it', () => {
  const validate = () => ({ isValid: false, errors: [{ field: 'M', rule: 'required', message: 'Every model needs an owner.' }], warnings: [] });
  const html = render({ initial: { name: 'D', models: [] }, validate, initialSelection: { kind: 'domain' }, labels: { 'message.required': 'Saknas.' } });
  assert.match(html, /<span>Every model needs an owner\.<\/span>/);
});

test('react: a warning of the validator is an issue that is shown, not only counted', () => {
  let state;
  const initial = { name: 'Shop', defaults: { fields: { code: { type: 'String', sensitvity: 'secret' } } } };
  renderToString(React.createElement(() => { state = useDomainComposer({ initial }); return null; }));
  assert.equal(state.status, 'warnings');
  assert.deepEqual(state.issues.all.map((i) => `${i.severity} ${i.rule} ${i.field}`), ['warning unknownAttribute defaults.fields.code.sensitvity']);
});
