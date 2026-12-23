import { SENSITIVITIES } from './model.js';
import type { ValidationError } from './types.js';
import { isObject, valueKind } from './values.js';

/** Says what is wrong with the shape of a value at a place of the document: nothing when it has this one. */
type Shape = (value: unknown, place: string) => ValidationError[];

const wrong = (place: string, message: string): ValidationError[] => [{ field: place, rule: 'shape', message }];

const kind = (what: string, fits: (value: unknown) => boolean): Shape => (value, place) =>
  fits(value) ? [] : wrong(place, `Expected ${what}, got ${valueKind(value)}.`);

const text = kind('a text', (value) => typeof value === 'string');
const flag = kind('true or false', (value) => typeof value === 'boolean');
const number = kind('a number', (value) => Number.isFinite(value));

const oneOf = (words: readonly string[]): Shape => (value, place) =>
  words.includes(value as string)
    ? []
    : wrong(place, `Expected one of ${words.join(', ')}, got ${typeof value === 'string' ? `'${value}'` : valueKind(value)}.`);

const listOf = (shape: Shape): Shape => (value, place) =>
  Array.isArray(value)
    ? value.flatMap((item, i) => shape(item, `${place}[${i}]`))
    : wrong(place, `Expected a list, got ${valueKind(value)}.`);

/** An object with these attributes. One that is absent or null is none, unless it is the one `needed`. Others mean nothing. */
const object = (attributes: Readonly<Record<string, Shape>>, needed?: string): Shape => (value, place) =>
  isObject(value)
    ? Object.entries(attributes).flatMap(([name, shape]) => {
        const at = place ? `${place}.${name}` : name;
        if (value[name] !== undefined && value[name] !== null) return shape(value[name], at);
        return name === needed ? wrong(at, `Expected a ${name}, got none.`) : [];
      })
    : wrong(place, `Expected an object, got ${valueKind(value)}.`);

/** An object that holds a part of this shape under each of its names. */
const objectOf = (shape: Shape): Shape => (value, place) =>
  object(isObject(value) ? Object.fromEntries(Object.keys(value).map((name) => [name, shape])) : {})(value, place);

/** The text that is short for a part, or the part itself. */
const textOr = (shape: Shape): Shape => (value, place) => (typeof value === 'string' ? [] : shape(value, place));

// What follows says of each attribute what `domain.schema.json` says of its shape. The `param` of a rule or a transform
// may be anything here: it has errors of its own.

const extensions = object({});
const authority = oneOf(['client', 'internal', 'external']);
const sensitivity = oneOf(SENSITIVITIES);
const rules = listOf(object({ type: text, description: text, severity: oneOf(['error', 'warn']) }));

const fieldType = object({ type: text, list: flag, description: text, searchable: flag, sensitivity, unit: text, rules });

const property = object(
  {
    name: text,
    type: text,
    id: text,
    description: text,
    required: flag,
    key: flag,
    list: flag,
    authority,
    searchable: flag,
    sensitivity,
    unit: text,
    deprecated: flag,
    ephemeral: flag,
    immutable: flag,
    relation: object({ as: text, description: text, inverse: text, inverseDescription: text }),
    rules,
    extensions
  },
  'name'
);

const mapping = object({
  name: text,
  provider: text,
  version: text,
  description: text,
  fields: listOf(
    textOr(object({ from: textOr(listOf(text)), to: text, transform: listOf(textOr(object({ type: text }))) }))
  )
});

const model = object({
  name: text,
  description: text,
  display: text,
  deprecated: flag,
  ephemeral: flag,
  scope: text,
  authority,
  ttl: text,
  count: object({ min: number, max: number }),
  mapsFrom: listOf(mapping),
  properties: listOf(property),
  extensions
});

const domain = object({
  name: text,
  version: text,
  description: text,
  defaults: object({
    formats: object({ date: text, time: text, dateTime: text }),
    fields: objectOf(fieldType)
  }),
  scopes: listOf(object({ name: text, description: text })),
  models: listOf(model),
  extensions
});

/**
 * What has the wrong shape in a document that comes from outside, each with its place, such as
 * `models[0].properties[1].rules`: a text where a list belongs, `"severity": "warning"`, a property
 * without a name (specification §5.6). `validateDomain` asks this before anything else, and the
 * other functions take a document that has none of it.
 */
export function shapeErrors(document: unknown): ValidationError[] {
  return domain(document, '');
}

/** The same for a model by itself. */
export const modelShapeErrors = (document: unknown): ValidationError[] => model(document, '');

/** The same for a mapping by itself. */
export const mappingShapeErrors = (document: unknown): ValidationError[] => mapping(document, '');
