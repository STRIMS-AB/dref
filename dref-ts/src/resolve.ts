import type { DomainDocument, DomainModel, DrefFieldType, DrefProperty, DrefRule, FieldType, ModelType, Sensitivity } from './types.js';
import {
  BUILTIN_FIELD_TYPES,
  classifyModel,
  embeddedValueName,
  getRules,
  isEmbeddedValue,
  isModelReference,
  modelReferenceName
} from './model.js';
import { say, wordedError } from './messages.js';
import { isFieldRef } from './rules.js';
import { isObject } from './values.js';

/**
 * A fully-expanded {@link DrefFieldType}: a base builtin field type plus the
 * declaration's list flag and rules merged with any inherited ones.
 */
export interface ResolvedFieldType {
  type: FieldType;
  list: boolean;
  rules: DrefRule[];
  description?: string;
  searchable?: boolean;
  sensitivity?: Sensitivity;
  unit?: string;
}

/** The field types of a domain, as far as they resolve. */
export interface FieldTypeExpansion {
  /** Every declared field type; null for one that comes down to no builtin. */
  resolved: Map<string, ResolvedFieldType | null>;
  /** The field types whose base leads back to themselves. */
  loops: Set<string>;
}

/** The models of a domain with every field type, reference and value model expanded. */
export interface ModelExpansion {
  /** In the order of the document. A property whose type the domain does not have keeps it. */
  models: DomainModel[];
  /** The first model of each name: the one meant wherever the name is used. */
  byName: Map<string, DomainModel>;
  /** How many of a property's rules, its first ones, come from its field type or the key it references. */
  inherited: Map<DrefProperty, number>;
}

/**
 * Works out a result for every name, where a name may build on one other name: a field type on
 * its base, a key on the key it refers to. Each is worked out once and after the one it builds
 * on, without recursion, so a chain may be of any length. A name on a loop has no result: null.
 */
function followChains<T>(
  names: Iterable<string>,
  baseOf: (name: string) => string | undefined,
  resolve: (name: string, base: T | null | undefined) => T | null
): { results: Map<string, T | null>; loops: Set<string> } {
  const results = new Map<string, T | null>();
  const loops = new Set<string>();
  for (const start of names) {
    const chain = new Set<string>();
    let name: string | undefined = start;
    while (name !== undefined && !results.has(name) && !chain.has(name)) {
      chain.add(name);
      name = baseOf(name);
    }
    const order = [...chain];
    if (name !== undefined && chain.has(name)) {
      for (const member of order.splice(order.indexOf(name))) {
        loops.add(member);
        results.set(member, null);
      }
    }
    for (const member of order.reverse()) {
      const base = baseOf(member);
      results.set(member, resolve(member, base === undefined ? undefined : results.get(base)));
    }
  }
  return { results, loops };
}

/** The declared field types, by name. */
function declaredFieldTypes(domain: DomainDocument): Record<string, DrefFieldType> {
  const declared = domain.defaults?.fields;
  return isObject(declared) ? declared : {};
}

/** Expands the field types of a domain. One that comes down to no builtin has no result, and stops none of the others. */
export function expandFieldTypes(domain: DomainDocument): FieldTypeExpansion {
  const declared = declaredFieldTypes(domain);
  const { results, loops } = followChains<ResolvedFieldType>(
    Object.keys(declared),
    (name) => {
      const base = declared[name]?.type;
      return BUILTIN_FIELD_TYPES.has(base) || !Object.hasOwn(declared, base) ? undefined : base;
    },
    (name, base) => {
      const own = declared[name];
      const under = base === undefined && BUILTIN_FIELD_TYPES.has(own?.type) ? builtin(own.type) : base;
      return under
        ? {
            type: under.type,
            list: under.list || !!own.list,
            rules: [...under.rules, ...getRules(own)],
            description: own.description,
            searchable: own.searchable ?? under.searchable,
            sensitivity: own.sensitivity ?? under.sensitivity,
            unit: own.unit ?? under.unit
          }
        : null;
    }
  );
  return { resolved: results, loops };
}

const builtin = (type: string): ResolvedFieldType => ({ type: type as FieldType, list: false, rules: [] });

const unknownFieldType = (name: string): Error =>
  wordedError(say('unresolved.fieldType', { type: name }));

/**
 * Expands a domain document's `defaults.fields` declarations into a lookup of
 * resolved field types (name -> builtin type, effective list flag, and merged
 * rules, inherited definitions first). Throws when a declaration is
 * unresolvable (unknown base or a cycle).
 */
export function resolveFieldTypes(domain: DomainDocument): Map<string, ResolvedFieldType> {
  const declared = declaredFieldTypes(domain);
  const { resolved, loops } = expandFieldTypes(domain);
  const complete = new Map<string, ResolvedFieldType>();
  for (const [name, fieldType] of resolved) {
    if (fieldType) {
      complete.set(name, fieldType);
      continue;
    }
    // Down from this one, the chain ends at a base that is not declared, or comes back to itself
    const chain = new Set([name]);
    let base = declared[name]?.type;
    while (Object.hasOwn(declared, base) && !chain.has(base)) {
      chain.add(base);
      base = declared[base]?.type;
    }
    throw loops.has(base)
      ? wordedError(say('unresolved.cycle', { chain: [...chain, base].join(' -> ') }))
      : unknownFieldType(base);
  }
  return complete;
}

/** Expands the models of a domain, also while some of their types lead nowhere. */
export function expandModels(domain: DomainDocument, fieldTypes: FieldTypeExpansion['resolved']): ModelExpansion {
  const declared = (domain.models ?? []).map((m): DomainModel => (isObject(m) ? m : ({} as DomainModel)));
  const declaredByName = firstOfEachName(declared);

  // A model reference is a foreign key: at instance level its value is the referenced model's key
  // value, so the property validates as that key and follows its rules: the key's field type's
  // (base first), then the key's own, through a key that is itself a reference. `immutable` and
  // rules naming a sibling (`$field`) stay with the key. A key that leads to no type (its chain
  // loops, or ends at an embedded value) has none: the reference is then a String with no rules.
  const keyOf = (modelName: string): DrefProperty | undefined => {
    const properties = declaredByName.get(modelName)?.properties ?? [];
    return properties.find((p) => p?.key) ?? properties[0];
  };
  const keys = followChains<{ type: FieldType; rules: DrefRule[] }>(
    declaredByName.keys(),
    (modelName) => {
      const type = keyOf(modelName)?.type;
      const next = isModelReference(type) ? modelReferenceName(type) : undefined;
      return next !== undefined && declaredByName.has(next) ? next : undefined;
    },
    (modelName, base) => {
      const key = keyOf(modelName);
      if (!key) return null;
      const own = BUILTIN_FIELD_TYPES.has(key.type) ? builtin(key.type) : fieldTypes.get(key.type);
      const under = base === undefined ? own : base;
      if (!under) return null;
      const rules = [...under.rules, ...getRules(key)].filter((r) => r.type !== 'immutable' && !isFieldRef(r.param));
      return { type: under.type, rules };
    }
  ).results;

  const inherited: ModelExpansion['inherited'] = new Map();
  const expandProperty = (prop: DrefProperty): DrefProperty => {
    const { type } = prop;
    if (BUILTIN_FIELD_TYPES.has(type)) return { ...prop };
    if (isEmbeddedValue(type)) return { ...prop, embeddedModelName: embeddedValueName(type) };
    if (isModelReference(type)) {
      const referenceModelName = modelReferenceName(type);
      if (!declaredByName.has(referenceModelName)) return { ...prop, referenceModelName };
      const key = keys.get(referenceModelName);
      const expanded: DrefProperty = { ...prop, type: key?.type ?? 'String', referenceModelName };
      if (key?.rules.length) expanded.rules = [...key.rules, ...getRules(prop)];
      inherited.set(expanded, key?.rules.length ?? 0);
      return expanded;
    }
    const fieldType = fieldTypes.get(type);
    if (!fieldType) return { ...prop };
    const expanded: DrefProperty = {
      ...prop,
      type: fieldType.type,
      list: !!prop.list || fieldType.list,
      searchable: prop.searchable ?? fieldType.searchable,
      sensitivity: prop.sensitivity ?? fieldType.sensitivity,
      unit: prop.unit ?? fieldType.unit,
      rules: [...fieldType.rules, ...getRules(prop)]
    };
    inherited.set(expanded, fieldType.rules.length);
    return expanded;
  };

  const models = declared.map(
    (model): DomainModel => ({
      ...model,
      properties: (model.properties ?? []).map((p) => expandProperty(isObject(p) ? (p as DrefProperty) : ({} as DrefProperty)))
    })
  );
  const byName = firstOfEachName(models);
  // Every model is expanded now, so a property that holds a value can hold the value's model too
  for (const property of models.flatMap((m) => m.properties)) {
    const embeddedModel = property.embeddedModelName && byName.get(property.embeddedModelName);
    if (embeddedModel) property.embeddedModel = embeddedModel;
  }
  return { models, byName, inherited };
}

/** The models by name; of two models with one name, the first. */
function firstOfEachName(models: DomainModel[]): Map<string, DomainModel> {
  const byName = new Map<string, DomainModel>();
  for (const model of models) {
    if (model.name && !byName.has(model.name)) byName.set(model.name, model);
  }
  return byName;
}

/**
 * Expands every domain field type reference in the document to a concrete
 * builtin-backed model: a property whose `type` names a field type is replaced
 * with its resolved builtin type, effective list flag, and rules (the
 * field type's rules come first, then the property's own). A `#Model` reference
 * becomes the type and rules of the key it refers to, and an `@ValueModel`
 * property carries the value model as `embeddedModel`. Throws when a
 * property references an undeclared field type. Use the result with
 * `validateInstance` / `validateWrite`.
 */
export function resolveModels(domain: DomainDocument): DomainModel[] {
  if (!domain || typeof domain !== 'object') return [];
  const { models } = expandModels(domain, resolveFieldTypes(domain));
  for (const property of models.flatMap((m) => m.properties)) {
    const { type } = property;
    if (type == null || BUILTIN_FIELD_TYPES.has(type) || isEmbeddedValue(type)) continue;
    if (!isModelReference(type)) throw unknownFieldType(type);
    // The model is not declared: the reference holds a key, of which nothing is known
    property.type = 'String';
  }
  return models;
}

/**
 * What each model of a domain is, in the order of the document. It knows what the field types
 * bring, which `classifyModel` on a model as it is written does not: one can make a property
 * immutable. A type the domain does not have is no obstacle, so a designer can ask while one is missing.
 */
export function classifyModels(domain: DomainDocument): ModelType[] {
  return expandModels(domain, expandFieldTypes(domain).resolved).models.map(classifyModel);
}
