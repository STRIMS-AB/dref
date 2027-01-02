// Checks the shared cases of conformance/: that each has the form its README describes, that its answer can be right,
// and that every question, error, change and transform of the specification has a case.
import { readFileSync, readdirSync } from 'node:fs';
import Ajv from 'ajv';

const json = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const spec = json('specification.json');
const documentErrors = [...spec.errors.document, ...spec.errors.model];
const list = (value) => (Array.isArray(value) ? value : [value]);

let failed = 0;

function fail(where, message) {
  failed += 1;
  console.error(`FAIL ${where}: ${message}`);
}

// What each question needs, what it answers and what it may have besides.
const shape = (properties, required = Object.keys(properties)) =>
  ({ type: 'object', additionalProperties: false, required, properties });
const string = { type: 'string', minLength: 1 };
const number = { type: 'integer', minimum: 1 };
const boolean = { type: 'boolean' };
const object = { type: 'object' };
const yes = { const: true };
const anything = {};
const array = (items) => ({ type: 'array', items });
const byName = (value) => ({ type: 'object', additionalProperties: value });

const chain = shape({ chain: shape({ length: number, times: number, width: number }) });
const domain = { anyOf: [string, chain, { type: 'object', not: { required: ['chain'] } }] };
const findings = array(shape({ field: string, rule: string }));
const report = shape({ errors: findings, warnings: findings }, ['errors']);
const { authority, properties } = spec.model.attributes;
const sensitivities = properties['property.attributes'].sensitivity.options;
const change = shape({
  severity: { enum: spec.compatibility.severities }, code: string, model: string, property: string, extension: string,
}, ['severity', 'code']);

const QUESTIONS = {
  validateDomain: [{}, report, { mayRefuse: yes }],
  validateInstance: [{ model: string, data: anything }, report, { stored: yes, mayRefuse: yes }],
  validateWrite: [
    { model: string, data: anything, writer: { enum: [...authority.options, null] } },
    report,
    { previous: object, requireUnowned: boolean },
  ],
  compatibility: [
    { after: domain },
    shape({ compatible: boolean, changes: array(change) }),
    { judges: byName({ anyOf: [shape({ same: string }), shape({ answer: string })] }) },
  ],
  mapping: [{ model: string, mapping: string, data: object }, object, { withoutModel: yes }],
  display: [{ model: string, data: object }, { type: ['string', 'null'] }, {}],
  effectiveSensitivity: [{ model: string }, byName({ enum: sensitivities }), { mayRefuse: yes }],
  durable: [{ model: string }, array(string), {}],
  classification: [{}, byName({ enum: ['configuration', 'event', 'value', 'entity'] }), {}],
};

const ajv = new Ajv({ allErrors: true, verbose: true });
const isDomain = ajv.compile(json('domain.schema.json'));
const isFile = ajv.compile(shape({ about: string, domains: byName(object), cases: array(object) }, ['about', 'cases']));
const isCase = {};
for (const [ask, [needs, expect, mayHave]] of Object.entries(QUESTIONS)) {
  const always = { name: string, ask: { const: ask }, domain, expect, ...needs };
  isCase[ask] = ajv.compile(shape({ ...always, ...mayHave }, Object.keys(always)));
}
const why = (check) => check.errors
  .map((e) => `${e.dataPath} ${e.message} ${e.params.additionalProperty ?? ''}`.trim()).join(', ');
const isBlank = (value) => typeof value === 'string' && value.trim() === '';
const withoutNulls = (document) => JSON.parse(JSON.stringify(document), (_, value) => value ?? undefined);

/** The document that { "chain": … } stands for. */
function chainOf({ length, times, width }) {
  const same = (count, type) => Array.from({ length: count }, (_, i) =>
    ({ name: `p${i + 1}`, type, rules: [{ type: 'immutable' }] }));
  const models = Array.from({ length }, (_, i) => ({
    name: `V${i + 1}`,
    properties: i + 1 < length ? same(times, `@V${i + 2}`) : same(width, 'Number'),
  }));
  return { name: 'Chain', models };
}

/** Every place of a value: `models[0].properties[1].rules`, and also the name of each property that has none. */
function placesIn(value, place = '') {
  const inside = Array.isArray(value)
    ? value.flatMap((item, i) => placesIn(item, `${place}[${i}]`))
    : value !== null && typeof value === 'object'
      ? Object.entries({ name: null, ...value }).flatMap(([key, held]) => placesIn(held, place ? `${place}.${key}` : key))
      : [];
  return [place, ...inside];
}

/** The fields of this document that a place such as '<Model>.<property>' stands for. */
function fieldsAt(place, document) {
  if (place === '<place>') return placesIn(document);
  const { scopes = [], models = [], defaults = {} } = document;
  const mappings = models.flatMap((m) => m.mapsFrom ?? []);
  switch (place) {
    case '<Model>':
    case '<ValueModel>':
      return models.map((m) => m.name);
    case '<Model>.<property>':
    case '<ValueModel>.<property>':
      return models.flatMap((m) => m.properties.map((p) => `${m.name}.${p.name}`));
    case '<property>':
      return models.flatMap((m) => m.properties.map((p) => p.name));
    case 'scopes[<name>]':
      return scopes.map((s) => `scopes[${s.name}]`);
    case 'defaults.formats.<slot>':
      return Object.keys(defaults.formats ?? {}).map((slot) => `defaults.formats.${slot}`);
    case 'defaults.fields.<name>':
      return Object.keys(defaults.fields ?? {}).map((name) => `defaults.fields.${name}`);
    case 'mapsFrom.<mapping>':
      return mappings.map((m) => `mapsFrom.${m.name}`);
    case '<source field>':
      return mappings.flatMap((m) => m.fields.flatMap((f) => (typeof f === 'string' ? f : f.from)));
    default:
      return [place];
  }
}

/** The document without what it has at these places. */
function without(places, value, place = '') {
  if (Array.isArray(value)) return value.map((item, i) => without(places, item, `${place}[${i}]`));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .map(([key, held]) => [key, held, place ? `${place}.${key}` : key])
    .filter(([, , at]) => !places.includes(at))
    .map(([key, held, at]) => [key, without(places, held, at)]));
}

const covered = new Set();

/** Checks the warnings of a document, and gives the document without what they are about. */
function checkWarnings(where, { expect: { warnings = [] } }, document) {
  if (warnings.length === 0) return document;
  for (const { rule, field } of warnings) {
    if (!spec.errors.documentWarnings.some((w) => w.rule === rule)) fail(where, `specification.json has no warning '${rule}'`);
    if (!placesIn(document).includes(field)) fail(where, `the document has nothing at '${field}'`);
    covered.add(`warning ${rule} at <place>`);
  }
  if (isDomain(document)) fail(where, 'domain.schema.json has nothing against the attributes of the document');
  return without(warnings.map((w) => w.field), document);
}

function checkDocument(where, c, given) {
  const document = checkWarnings(where, c, given);
  if (c.expect.errors.length === 0) {
    // For validateDomain a blank text or null is as none, while the schema refuses it.
    const refused = !isDomain(withoutNulls(document)) && !isDomain.errors.every((e) => isBlank(e.data));
    if (refused) fail(where, `domain.schema.json refuses the document: ${why(isDomain)}`);
  }
  if (c.expect.errors.some((e) => e.rule === 'shape')) {
    if (isDomain(document)) fail(where, 'domain.schema.json has nothing against the shape of the document');
    if (c.expect.errors.some((e) => e.rule !== 'shape')) fail(where, 'has other errors beside those of its shape');
  }
  let mayRefuse = false;
  let alwaysReported = true;
  for (const { rule, field } of c.expect.errors) {
    const known = documentErrors.filter((e) => e.rule === rule)
      .flatMap((e) => list(e.field).map((place) => ({ place, mayRefuse: e.mayRefuse === true })))
      .filter((e) => fieldsAt(e.place, document).includes(field));
    if (known.length === 0) fail(where, `specification.json has no error '${rule}' at '${field}' of this document`);
    for (const e of known) covered.add(`error ${rule} at ${e.place}`);
    if (known.some((e) => e.mayRefuse)) mayRefuse = true;
    if (known.every((e) => e.mayRefuse)) alwaysReported = false;
  }
  if (c.mayRefuse && !mayRefuse) fail(where, 'has mayRefuse, but no error that allows it');
  if (!c.mayRefuse && !alwaysReported) fail(where, 'has an error that allows a refusal, but no mayRefuse');
}

function checkRecord(where, c, document) {
  const reported = [...spec.errors.record, ...(c.ask === 'validateWrite' ? spec.errors.write : [])].map((e) => e.rule);
  const declared = JSON.stringify([document.defaults, document.models]);
  for (const { rule } of [...c.expect.errors, ...(c.expect.warnings ?? [])]) {
    if (reported.includes(rule)) covered.add(`error ${rule} of a record`);
    else if (declared.includes(`"type":"${rule}"`)) covered.add('error <rule> of a record');
    else fail(where, `neither specification.json nor the document has the rule '${rule}'`);
  }
}

function checkChanges(where, c) {
  for (const { severity, code, extension } of c.expect.changes) {
    const known = spec.compatibility.changes.find((x) => x.code === code);
    const judged = c.judges?.[extension] !== undefined;
    if (!known) fail(where, `specification.json has no change '${code}'`);
    else if (!judged && !list(known.severity).includes(severity)) fail(where, `'${code}' is not ${severity}`);
    covered.add(`change ${severity} ${code}`);
  }
  const compatible = c.expect.changes.every((x) => x.severity === 'NON_BREAKING');
  if (c.expect.compatible !== compatible) fail(where, 'compatible does not agree with the changes');
}

function checkCase(where, c, domains) {
  if (!isCase[c.ask]) return fail(where, `there is no question '${c.ask}'`);
  if (!isCase[c.ask](c)) return fail(where, why(isCase[c.ask]));
  covered.add(`question ${c.ask}`);

  const [document, after] = [c.domain, c.after].map((d) =>
    (typeof d === 'string' ? domains[d] : d?.chain ? chainOf(d.chain) : d));
  if (!document) return fail(where, `the file has no domain '${c.domain}'`);
  if (c.ask === 'validateDomain') return checkDocument(where, c, document);
  for (const d of [document, after]) {
    if (d && !c.mayRefuse && !isDomain(d)) fail(where, `domain.schema.json refuses the document: ${why(isDomain)}`);
  }
  if (c.ask === 'compatibility') return checkChanges(where, c);
  if (c.ask === 'classification') return;

  const model = document.models.find((m) => m.name === c.model);
  if (!model) return fail(where, `the domain has no model '${c.model}'`);
  if (c.ask === 'mapping') {
    const mapping = model.mapsFrom?.find((m) => m.name === c.mapping);
    if (!mapping) return fail(where, `the model has no mapping '${c.mapping}'`);
    const steps = mapping.fields.flatMap((f) => f.transform ?? []);
    for (const step of steps) covered.add(`transform ${step.type ?? step}`);
  }
  if (c.ask === 'validateInstance' || c.ask === 'validateWrite') checkRecord(where, c, document);
}

const files = readdirSync(new URL('../conformance/', import.meta.url)).filter((f) => f.endsWith('.json')).sort();
let count = 0;
for (const name of files) {
  const file = json(`conformance/${name}`);
  if (!isFile(file)) {
    fail(name, why(isFile));
    continue;
  }
  const domains = file.domains ?? {};
  const names = new Set();
  for (const c of file.cases) {
    const where = `${name}, '${c.name}'`;
    if (names.has(c.name)) fail(where, 'an earlier case has this name');
    names.add(c.name);
    checkCase(where, c, domains);
    count += 1;
  }
  for (const d of Object.keys(domains)) {
    if (!file.cases.some((c) => c.domain === d || c.after === d)) fail(name, `no case uses the domain '${d}'`);
  }
}

// `custom` runs the caller's own code, so no case can hold it.
const transforms = Object.values(spec.transformations).flatMap((t) => Object.keys(t)).filter((id) => id !== 'custom');
const toCover = [
  ...Object.keys(QUESTIONS).map((ask) => `question ${ask}`),
  ...documentErrors.flatMap((e) => list(e.field).map((place) => `error ${e.rule} at ${place}`)),
  ...spec.errors.documentWarnings.flatMap((w) => list(w.field).map((place) => `warning ${w.rule} at ${place}`)),
  ...[...spec.errors.record, ...spec.errors.write].map((e) => `error ${e.rule} of a record`),
  ...spec.compatibility.changes.flatMap((x) => list(x.severity).map((severity) => `change ${severity} ${x.code}`)),
  ...transforms.map((id) => `transform ${id}`),
];
for (const item of new Set(toCover)) {
  if (!covered.has(item)) fail('conformance', `no case for: ${item}`);
}

if (failed > 0) {
  process.exit(1);
}
console.log(`OK: ${count} shared cases in ${files.length} files have the right form and cover the specification.`);
