import { SENSITIVITIES } from './model.js';
import { kindOf, say, worded, type MessageCode } from './messages.js';
import type { ValidationError, Wording } from './types.js';
import { isObject } from './values.js';

/**
 * Says what is wrong with the shape of a value at a place of the document, and which attributes it has that DRef
 * does not: nothing when it has this shape and no others.
 */
type Shape = (value: unknown, place: string) => ValidationError[];

const wrong = (place: string, wording: Wording): ValidationError[] => [worded(place, 'shape', wording)];

const UNKNOWN_ATTRIBUTE = 'unknownAttribute';

const unknown = (place: string): ValidationError =>
  worded(place, UNKNOWN_ATTRIBUTE, say(UNKNOWN_ATTRIBUTE, { place }));

const kind = (expected: MessageCode, fits: (value: unknown) => boolean): Shape => (value, place) =>
  fits(value) ? [] : wrong(place, say(expected, { got: kindOf(value) }));

const text = kind('shape.text', (value) => typeof value === 'string');
const flag = kind('shape.flag', (value) => typeof value === 'boolean');
const number = kind('shape.number', (value) => Number.isFinite(value));

const oneOf = (words: readonly string[]): Shape => (value, place) =>
  words.includes(value as string)
    ? []
    : wrong(place, say('shape.oneOf', { allowed: words, got: typeof value === 'string' ? `'${value}'` : kindOf(value) }));

const listOf = (shape: Shape): Shape => (value, place) =>
  Array.isArray(value)
    ? value.flatMap((item, i) => shape(item, `${place}[${i}]`))
    : wrong(place, say('shape.list', { got: kindOf(value) }));

const inside = (place: string, name: string): string => (place ? `${place}.${name}` : name);

/** An object with these attributes, and maybe others. One that is absent or null is none, unless it is the one `needed`. */
const openObject = (attributes: Readonly<Record<string, Shape>>, needed?: string): Shape => (value, place) =>
  isObject(value)
    ? Object.entries(attributes).flatMap(([name, shape]) => {
        const at = inside(place, name);
        if (value[name] !== undefined && value[name] !== null) return shape(value[name], at);
        return name === needed ? wrong(at, say('shape.missing', { name })) : [];
      })
    : wrong(place, say('shape.object', { got: kindOf(value) }));

/** An object with these attributes and no others. */
const object = (attributes: Readonly<Record<string, Shape>>, needed?: string): Shape => {
  const known = openObject(attributes, needed);
  return (value, place) => [
    ...known(value, place),
    ...Object.entries(isObject(value) ? value : {})
      .filter(([name, held]) => !Object.hasOwn(attributes, name) && held !== undefined && held !== null)
      .map(([name]) => unknown(inside(place, name)))
  ];
};

/** An object that holds a part of this shape under each of its names. */
const objectOf = (shape: Shape): Shape => (value, place) =>
  openObject(isObject(value) ? Object.fromEntries(Object.keys(value).map((name) => [name, shape])) : {})(value, place);

/** The text that is short for a part, or the part itself. */
const textOr = (shape: Shape): Shape => (value, place) => (typeof value === 'string' ? [] : shape(value, place));

// What follows says of each attribute what `domain.schema.json` says of its shape. The `param` of a rule or a transform
// may be anything here: it has errors of its own.

const anything: Shape = () => [];
const extensions = openObject({});
const authority = oneOf(['client', 'internal', 'external']);
const sensitivity = oneOf(SENSITIVITIES);
const rules = listOf(object({ type: text, param: anything, description: text, severity: oneOf(['error', 'warn']) }));

const fieldType = object({ type: text, list: flag, description: text, searchable: flag, sensitivity, unit: text, rules });

const propertyAttributes = {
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
};
const property = object(propertyAttributes, 'name');

/** A property of a model by itself, which may come from `resolveModels`: with what that adds. */
const resolvedProperty = object(
  { ...propertyAttributes, referenceModelName: anything, embeddedModelName: anything, embeddedModel: anything },
  'name'
);

const mapping = object({
  name: text,
  provider: text,
  version: text,
  description: text,
  fields: listOf(
    textOr(object({ from: textOr(listOf(text)), to: text, transform: listOf(textOr(object({ type: text, param: anything }))) }))
  )
});

const modelWith = (propertyShape: Shape): Shape =>
  object({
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
    properties: listOf(propertyShape),
    extensions
  });
const modelAlone = modelWith(resolvedProperty);

const domain = object({
  $schema: anything,
  name: text,
  version: text,
  description: text,
  // What else `defaults` holds is allowed (specification §5.1)
  defaults: openObject({
    formats: object({ date: text, time: text, dateTime: text }),
    fields: objectOf(fieldType)
  }),
  scopes: listOf(object({ name: text, description: text })),
  models: listOf(modelWith(property)),
  extensions
});

const errorsOf = (found: ValidationError[]): ValidationError[] => found.filter((e) => e.rule !== UNKNOWN_ATTRIBUTE);
const warningsOf = (found: ValidationError[]): ValidationError[] => found.filter((e) => e.rule === UNKNOWN_ATTRIBUTE);

/**
 * What has the wrong shape in a document that comes from outside, each with its place, such as
 * `models[0].properties[1].rules`: a text where a list belongs, `"severity": "warning"`, a property
 * without a name (specification §5.6). `validateDomain` asks this before anything else, and the
 * other functions take a document that has none of it.
 */
export function shapeErrors(document: unknown): ValidationError[] {
  return errorsOf(domain(document, ''));
}

/** The same for a model by itself. */
export const modelShapeErrors = (document: unknown): ValidationError[] => errorsOf(modelAlone(document, ''));

/** The same for a mapping by itself. */
export const mappingShapeErrors = (document: unknown): ValidationError[] => errorsOf(mapping(document, ''));

/**
 * The attributes of a document that DRef does not have, such as a misspelled one, each with its place:
 * `models[0].properties[1].requierd`. They are warnings (specification §5.6): nothing else looks at them.
 */
export const unknownAttributes = (document: unknown): ValidationError[] =>
  isObject(document) ? warningsOf(domain(document, '')) : [];

/** The same for a model by itself. */
export const modelUnknownAttributes = (document: unknown): ValidationError[] => warningsOf(modelAlone(document, ''));

/** The same for a mapping by itself. */
export const mappingUnknownAttributes = (document: unknown): ValidationError[] => warningsOf(mapping(document, ''));
