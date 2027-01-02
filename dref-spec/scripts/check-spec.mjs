// Checks that SPECIFICATION.md, specification.json, domain.schema.json and transformations-catalog.json say the same
// where they list the same things: attributes, errors, changes and transforms.
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const text = read('SPECIFICATION.md');
const spec = JSON.parse(read('specification.json'));
const schema = JSON.parse(read('domain.schema.json'));
const catalog = JSON.parse(read('transformations-catalog.json'));
const list = (value) => (Array.isArray(value) ? value : [value]);

let failed = 0;

function fail(message) {
  failed += 1;
  console.error(`FAIL ${message}`);
}

/** Each source is a file and what it lists. */
function same(what, sources) {
  const all = new Set(Object.values(sources).flat());
  for (const item of all) {
    for (const [file, items] of Object.entries(sources)) {
      if (!items.includes(item)) fail(`${what}: ${file} does not have '${item}'`);
    }
  }
}

/** The rows of the tables in a section, each a list of cells. */
function rows(number) {
  const section = text.split(/^#+ (?=\d)/m).find((part) => part.startsWith(`${number} `));
  return section.split('\n')
    .filter((line) => line.startsWith('|') && !line.startsWith('| :'))
    .map((line) => line.slice(1, -1).split('|').map((cell) => cell.trim()));
}

/** The names in a cell, with what follows them: [['ttlShortened', ''], ['param', '†']] */
const names = (cell) => [...cell.matchAll(/`([^`]+)`( †)?/g)].map((m) => [m[1], (m[2] ?? '').trim()]);

same('version', {
  'SPECIFICATION.md': [text.match(/^\*\*Version:\*\* (\S+)/m)?.[1]],
  'specification.json': [spec.version],
});

// Attributes
const inText = (number) => rows(number).map(([cell]) => cell.match(/^\*\*`([^`.]+)`\*\*$/)?.[1]).filter(Boolean);
const model = schema.properties.models.items;
const property = model.properties.properties.items;
const inSchema = (shape) => Object.keys(shape.properties);
const inSpec = (attributes) => Object.keys(attributes).filter((name) => name !== 'property.authority');

same('attributes of a domain', {
  'SPECIFICATION.md': inText('5.1'),
  'domain.schema.json': inSchema(schema),
  'specification.json': ['$schema', ...inSpec(spec.domain.attributes)],
});
same('attributes of a scope', {
  'SPECIFICATION.md': inText('5.2'),
  'domain.schema.json': inSchema(schema.properties.scopes.items),
  'specification.json': inSpec(spec.scope.attributes),
});
same('attributes of a model', {
  'SPECIFICATION.md': inText('2.1'),
  'domain.schema.json': inSchema(model),
  'specification.json': inSpec(spec.model.attributes),
});
same('attributes of a property', {
  'domain.schema.json': inSchema(property),
  'specification.json': inSpec(spec.model.attributes.properties['property.attributes']),
});
same('attributes of a mapping', {
  'SPECIFICATION.md': inText('6.1'),
  'domain.schema.json': inSchema(model.properties.mapsFrom.items),
  'specification.json': inSpec(spec.mappings.definition.attributes),
});

// Errors and warnings of a document
const error = (rule, field, mayRefuse) => `${rule} at ${field}${mayRefuse ? ', may refuse' : ''}`;
same('errors', {
  'SPECIFICATION.md': rows('5.6').filter(([rule]) => rule !== '`rule`').flatMap(([rules, field]) => {
    const inWords = { 'the source field': '<source field>', 'the place': '<place>' };
    const fields = inWords[field] ? [inWords[field]] : names(field).map(([name]) => name);
    return names(rules).flatMap(([rule, mark]) => fields.map((f) => error(rule, f, mark === '†')));
  }),
  'specification.json': [...spec.errors.document, ...spec.errors.model, ...spec.errors.documentWarnings].flatMap((e) =>
    list(e.field).map((field) => error(e.rule, field, e.mayRefuse))),
});

// Changes: UNKNOWN, for extensions only, is not in the table.
same('changes', {
  'SPECIFICATION.md': rows('5.4').slice(1).flatMap(([, breaking, nonBreaking]) => [
    ...names(breaking).map(([code]) => `BREAKING ${code}`),
    ...names(nonBreaking).map(([code]) => `NON_BREAKING ${code}`),
  ]),
  'specification.json': spec.compatibility.changes.filter((c) => c.severity !== 'UNKNOWN').flatMap((c) =>
    list(c.severity).map((severity) => `${severity} ${c.code}`)),
});

// Transforms
const transform = (category, id, t) =>
  `${category} ${id}, ${t.requiresParameter ? 'with' : 'without'} a parameter: ${t.description}`;
same('transforms', {
  'specification.json': Object.entries(spec.transformations).flatMap(([category, transforms]) =>
    Object.entries(transforms).map(([id, t]) => transform(category, id, t))),
  'transformations-catalog.json': Object.entries(catalog.categories).flatMap(([category, transforms]) =>
    transforms.map((t) => transform(category, t.id, t))),
});

if (failed > 0) {
  process.exit(1);
}
console.log('OK: SPECIFICATION.md, specification.json, domain.schema.json and transformations-catalog.json agree.');
