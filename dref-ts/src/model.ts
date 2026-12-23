import type { DomainModel, DrefProperty, DrefRule, ModelAuthority, ModelType, Sensitivity } from './types.js';

export function getRules(target?: { rules?: DrefRule[] } | null): DrefRule[] {
  return target?.rules ?? [];
}

/**
 * Prefix that marks a property `type` as a cross-model reference (a foreign
 * key). A `#Customer` type links the property to the `Customer` model's key
 * property; its runtime value is the referenced key. See the specification's
 * "Model References" section.
 */
export const MODEL_REFERENCE_PREFIX = '#';

/** True when a property `type` is a cross-model reference (e.g. `#Customer`). */
export function isModelReference(type: unknown): type is `#${string}` {
  return typeof type === 'string' && type.startsWith(MODEL_REFERENCE_PREFIX);
}

/**
 * The referenced model name for a `#Model` type. Returns the input unchanged
 * when it is not a reference.
 */
export function modelReferenceName(type: string): string {
  return isModelReference(type) ? type.slice(MODEL_REFERENCE_PREFIX.length) : type;
}

/**
 * Prefix that marks a property `type` as an embedded value: the property holds an
 * object of that value model (e.g. `@Address`), not the key of a record as `#Model`
 * does. See the specification's "Embedded Value Models" section.
 */
export const EMBEDDED_VALUE_PREFIX = '@';

/** True when a property `type` is an embedded value (e.g. `@Address`). */
export function isEmbeddedValue(type: unknown): type is `@${string}` {
  return typeof type === 'string' && type.startsWith(EMBEDDED_VALUE_PREFIX);
}

/**
 * The value model's name for an `@ValueModel` type. Returns the input unchanged
 * when it is not an embedded value.
 */
export function embeddedValueName(type: string): string {
  return isEmbeddedValue(type) ? type.slice(EMBEDDED_VALUE_PREFIX.length) : type;
}

/** The builtin scalar field types a field type or property type may resolve to. */
export const BUILTIN_FIELD_TYPES: ReadonlySet<string> = new Set([
  'String',
  'Number',
  'Integer',
  'Boolean',
  'Date',
  'DateTime',
  'Time'
]);

/** Who may set a property: its own authority when declared, otherwise its model's (default `internal`). */
export function effectiveAuthority(property: DrefProperty, model: DomainModel): ModelAuthority {
  return property.authority ?? model.authority ?? 'internal';
}

/** Whether a property is never stored: its own `ephemeral` when declared, otherwise its model's (default false). */
export function effectiveEphemeral(property: DrefProperty, model: DomainModel): boolean {
  return property.ephemeral ?? model.ephemeral ?? false;
}

/**
 * The model without its ephemeral properties, and nothing else changed: what a stored record
 * is checked against, with `validateInstance(stored, durableModel(model))`. The live record is
 * checked against the model itself.
 */
export function durableModel(model: DomainModel): DomainModel {
  return { ...model, properties: (model.properties ?? []).filter((p) => !effectiveEphemeral(p, model)) };
}

/** From the least to the most sensitive. */
export const SENSITIVITIES: readonly Sensitivity[] = ['public', 'internal', 'personal', 'secret'];

/**
 * How sensitive what a property holds is: the highest among its own `sensitivity` (default
 * `internal`) and those of every property inside the value it holds, all the way down. An
 * address is `personal` when the street in it is. What is not known counts as `secret`: a word
 * that is not a sensitivity, and a value whose model is missing. So it takes a property of a
 * model of `resolveModels`, which knows the value models.
 */
export function effectiveSensitivity(property: DrefProperty): Sensitivity {
  let highest = 0;
  const raise = ({ sensitivity, type, embeddedModel }: DrefProperty): void => {
    const own = SENSITIVITIES.indexOf(sensitivity ?? 'internal');
    const known = own >= 0 && (embeddedModel !== undefined || !isEmbeddedValue(type));
    highest = Math.max(highest, known ? own : SENSITIVITIES.length - 1);
  };
  raise(property);
  // The set grows by each value model found inside, and holds one that is found twice only once
  const inside = new Set(property.embeddedModel ? [property.embeddedModel] : []);
  for (const model of inside) {
    for (const p of model.properties ?? []) {
      raise(p);
      if (p.embeddedModel) inside.add(p.embeddedModel);
    }
  }
  return SENSITIVITIES[highest];
}

/** Where a path into values leads: the names on the way, and the property at its end. */
export interface PropertyPath {
  names: string[];
  /** Undefined when the way goes into a value whose model is not known: the model is not one of `resolveModels`. */
  property?: DrefProperty;
}

/**
 * Follows a path such as `address.city` from a model into the values it holds. A property
 * whose whole name is the text, dot included, is meant first. Null when it leads to no
 * property: a path goes neither through a list nor through a reference.
 */
export function followPath(model: DomainModel, path: string): PropertyPath | null {
  const names: string[] = [];
  let inside: DomainModel | undefined = model;
  let rest = path;
  while (inside) {
    const named = (name: string) => (inside?.properties ?? []).find((p) => p?.name === name);
    const property = named(rest);
    if (property) return { names: [...names, rest], property };
    const dot = rest.indexOf('.');
    const holder = dot < 0 ? undefined : named(rest.slice(0, dot));
    if (!holder || holder.list || !isEmbeddedValue(holder.type)) return null;
    names.push(holder.name);
    rest = rest.slice(dot + 1);
    inside = holder.embeddedModel;
  }
  return { names: [...names, ...rest.split('.')] };
}

/**
 * Whether the model constrains the number of instances (a count range is declared).
 */
export function modelHasCountRange(model: DomainModel): boolean {
  return model.count?.min != null || model.count?.max != null;
}

/**
 * A property is immutable when it declares the `immutable` rule.
 */
export function propertyIsImmutable(property: DrefProperty): boolean {
  return !!property.immutable || (property.rules || []).some(c => c.type === 'immutable');
}

/**
 * A model instance is immutable when every property is immutable.
 */
export function modelIsImmutable(model: DomainModel): boolean {
  return (model.properties || []).length > 0 &&
    (model.properties || []).every(propertyIsImmutable);
}

export function modelIsMutable(model: DomainModel): boolean {
  return !modelIsImmutable(model);
}

/**
 * Architectural classification is derived, not declared (DRef 1.1.0 §2.2):
 * - `configuration` when the model declares a count range and either has no key
 *   or caps instances at `max: 1` (so a keyed model with `max: 50000` stays an `entity`);
 * - `event` when every property (at least one) is immutable and the model has a key;
 * - `value` when every property (at least one) is immutable and the model has no key;
 * - `entity` otherwise (must declare at least one key property).
 */
export function classifyModel(model: DomainModel): ModelType {
  const hasKey = (model.properties || []).some(p => !!p.key);
  if (modelHasCountRange(model) && (!hasKey || model.count?.max === 1)) return 'configuration';
  if (modelIsImmutable(model)) return hasKey ? 'event' : 'value';
  return 'entity';
}
