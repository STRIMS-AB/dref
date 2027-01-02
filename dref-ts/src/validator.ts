import type {
  DocumentError,
  DomainDocument,
  DomainModel,
  DrefProperty,
  DrefRule,
  Formats,
  ModelAuthority,
  ValidationError,
  ValidationResult,
  Wording
} from './types.js';
import { formatOf, formatSlot, isEpochFormat, readDate, writeDateObject } from './dates.js';
import { hasValidDisplaySyntax, referencedDisplayProperties } from './display.js';
import { MAX_OPENED_PROPERTIES, measureEmbedding } from './embedding.js';
import { kindOf, say, worded, type MessageCode } from './messages.js';
import { mappingTarget, transformIssue, validateMappingDefinition } from './mapper.js';
import {
  BUILTIN_FIELD_TYPES,
  classifyModel,
  effectiveAuthority,
  effectiveEphemeral,
  embeddedValueName,
  followPath,
  getRules,
  isEmbeddedValue,
  isModelReference,
  modelReferenceName,
  propertyIsImmutable
} from './model.js';
import { expandFieldTypes, expandModels, type ModelExpansion } from './resolve.js';
import { fieldRefIssue, isFieldRef, isListRule, paramIssue, ruleCannotRun, ruleIssue, withSibling } from './rules.js';
import { modelShapeErrors, modelUnknownAttributes, shapeErrors, unknownAttributes } from './shape.js';
import { equalValues, hasText, isObject, readValue, trimBlanks } from './values.js';

export function errorIssue(field: string, code: string, message: string): ValidationError {
  return { field, rule: code, message };
}

const MODEL_NAME_REGEX = /^[A-Z][a-zA-Z0-9_]*$/;
const SCOPE_NAME_REGEX = /^[a-z0-9_-]+$/;
const FIELD_TYPE_NAME_REGEX = /^[a-zA-Z][a-zA-Z0-9_]*$/;
const EXTENSION_KEY_REGEX = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const TTL_REGEX = /^([1-9][0-9]*)([smhdMy])$/;
const RELATION_NAME_REGEX = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const RELATION_KEY_SUFFIX = /(?<=[a-z0-9])_?(?:ID|Id|No|Nr|Num|Number|Code|Key|Ref)(s?)$|_(?:id|no|nr|num|number|code|key|ref)(s?)$/;

const TTL_UNITS: Record<string, number> = {
  s: 1,
  m: 60,
  h: 3600,
  d: 86400,
  M: 30 * 86400,
  y: 365 * 86400
};

export function isValidTtl(ttl: unknown): ttl is string {
  return typeof ttl === 'string' && TTL_REGEX.test(ttl.trim());
}

export function parseTtlSeconds(ttl: string): number {
  const m = typeof ttl === 'string' ? TTL_REGEX.exec(ttl.trim()) : null;
  if (!m) {
    throw new Error(`Invalid ttl '${ttl}': expected positive integer + unit (s, m, h, d, M, y).`);
  }
  return Number(m[1]) * TTL_UNITS[m[2]];
}

export function isValidRelationName(name: unknown): name is string {
  return typeof name === 'string' && name.toLowerCase() !== 'none' && RELATION_NAME_REGEX.test(name);
}

export function defaultRelationAs(propertyName: string): string | null {
  if (!propertyName || !propertyName.trim()) return null;
  const m = RELATION_KEY_SUFFIX.exec(propertyName);
  if (!m) return null;
  const base = propertyName.slice(0, m.index);
  const plural = m[1] ?? m[2] ?? '';
  const candidate = base + plural;
  if (candidate.toLowerCase() === propertyName.toLowerCase() || !isValidRelationName(candidate)) return null;
  return candidate;
}

/**
 * Thrown by `validateInstanceOrThrow` / `validateModelOrThrow` when validation
 * does not pass. The offending result is available via `.result`.
 */
export class DrefValidationError extends Error {
  readonly result: ValidationResult;

  constructor(result: ValidationResult) {
    super(
      `Validation failed with ${result.errors.length} error(s)${
        result.warnings.length ? ` and ${result.warnings.length} warning(s)` : ''
      }.`
    );
    this.name = 'DrefValidationError';
    this.result = result;
  }
}

function throwIfInvalid(result: ValidationResult): void {
  if (!result.isValid) {
    throw new DrefValidationError(result);
  }
}

// The errors of a document (specification §5.6) -------------------------------------------------

/** What is wrong, without the part of the document it is in, as the validation results have it. */
function toResult(errors: DocumentError[], warnings: ValidationError[]): ValidationResult {
  return {
    isValid: errors.length === 0,
    errors: errors.map(({ field, rule, message, wording }) => ({ field, rule, message, ...(wording && { wording }) })),
    warnings
  };
}

/**
 * Validates a domain model definition itself: its attributes, and that every rule can run
 * on its property (specification §4.7): `unknownRule` (not in regl's catalog),
 * `ruleType` (it targets another type, such as `positive` on a `String`, or
 * `range` on a property that is not a list), `rulePattern` (a `pattern` that is
 * not a regular expression), `param` (a parameter the rule does not take). What a field
 * type, a model reference or an embedded value brings is checked by
 * {@link validateDomain}, which knows them.
 *
 * `formats` are the domain's: a `Date`, `DateTime` or `Time` whose format is
 * `epoch` or `epochMillis` holds a number, so its rules must be rules for a
 * number of seconds or milliseconds. {@link validateDomain} passes them.
 */
export function validateModel(model: DomainModel, formats?: Formats): ValidationResult {
  const wrongShape = modelShapeErrors(model);
  return toResult(wrongShape.length > 0 ? wrongShape : modelErrors(model, formats), modelUnknownAttributes(model));
}

/**
 * The errors of one model. With its `expansion`, the model is one of the domain's expanded
 * models; without, what only the domain can tell is left out.
 */
function modelErrors(model: DomainModel, formats?: Formats, expansion?: ModelExpansion): DocumentError[] {
  const errors: DocumentError[] = [];
  const properties = model.properties ?? [];

  if (!model.name || !MODEL_NAME_REGEX.test(model.name)) {
    errors.push(worded('name', 'pattern', say('pattern.modelName')));
  }

  if (model.scope != null && !SCOPE_NAME_REGEX.test(model.scope)) {
    errors.push(worded('scope', 'pattern', say('pattern.modelScope')));
  }

  if (hasText(model.ttl) && !isValidTtl(model.ttl)) {
    errors.push(worded('ttl', 'pattern', say('pattern.ttl')));
  }

  const min = model.count?.min ?? 0;
  const max = model.count?.max ?? Infinity;
  if (min < 0) {
    errors.push(worded('count', 'greaterThanOrEqual', say('greaterThanOrEqual.countMin')));
  }
  if (max < 0) {
    errors.push(worded('count', 'range', say('range.countMax')));
  } else if (min > max) {
    errors.push(worded('count', 'range', say('range.count', { min, max })));
  }

  const names = new Set<string>();
  properties.forEach((prop, property) => {
    const error = (rule: string, wording: Wording): void => {
      errors.push({ ...worded(prop.name, rule, wording), property });
    };

    if (names.has(prop.name)) {
      error('duplicateProperty', say('duplicateProperty', { name: prop.name }));
    }
    names.add(prop.name);

    if (prop.key && isEmbeddedValue(prop.type)) {
      error('embeddedValueKey', say('embeddedValueKey', { name: prop.name, type: prop.type }));
    }

    // A key that is not stored leaves records without one, unless nothing of the model is stored
    if (prop.key && effectiveEphemeral(prop, model) && !(model.ephemeral && properties.every((p) => p.ephemeral !== false))) {
      error('ephemeralKey', say('ephemeralKey', { name: prop.name }));
    }

    if (prop.relation) {
      if (!isModelReference(prop.type) && !prop.referenceModelName) {
        error('invalidRelation', say('invalidRelation', { name: prop.name }));
      } else {
        const { as, inverse } = prop.relation;
        if (hasText(as) && !isValidRelationName(as.trim())) {
          error('invalidRelationName', say('invalidRelationName.as', { name: as }));
        }
        if (hasText(inverse) && !isValidRelationName(inverse.trim())) {
          error('invalidRelationName', say('invalidRelationName.inverse', { name: inverse }));
        }
      }
    }

    const inherited = expansion?.inherited.get(prop) ?? 0;
    getRules(prop).forEach((rule, i) => {
      // A wrong parameter is wrong on any property: it is reported where the rule is written
      const own = i >= inherited;
      const wrongParam = own ? paramIssue(rule) : null;
      if (wrongParam) error('param', wrongParam);
      const cannotRun = ruleCannotRun(rule, prop, formats);
      if (cannotRun) error(cannotRun.rule, cannotRun.wording);
      const wrongRef = isFieldRef(rule.param) ? fieldRefIssue(rule, prop, properties) : null;
      if (wrongRef && (own || wrongRef.rule !== 'fieldRef')) error(wrongRef.rule, wrongRef.wording);
    });
  });

  // Where a path leads. Alone, a model does not tell what is inside the values it holds.
  const leadsNowhere = (path: string): boolean => {
    const found = followPath(model, path);
    return !found || (!!expansion && !found.property);
  };

  if (!hasValidDisplaySyntax(model.display)) {
    errors.push(worded('display', 'pattern', say('pattern.display', { display: String(model.display) })));
  } else {
    for (const name of referencedDisplayProperties(model.display)) {
      if (leadsNowhere(name)) {
        errors.push(worded('display', 'unknownDisplayProperty', say('unknownDisplayProperty', { name })));
      } else if (isEmbeddedValue(followPath(model, name)?.property?.type)) {
        errors.push(worded('display', 'embeddedValueDisplay', say('embeddedValueDisplay', { name })));
      }
    }
  }

  (model.mapsFrom ?? []).forEach((definition, mapping) => {
    const error = (rule: string, wording: Wording): void => {
      errors.push({ ...worded(`mapsFrom.${definition.name}`, rule, wording), mapping });
    };
    for (const e of validateMappingDefinition(definition).errors) errors.push({ ...e, mapping });
    for (const field of definition.fields ?? []) {
      const target = mappingTarget(field);
      if (hasText(target) && leadsNowhere(target)) {
        error('unknownMappingTarget', say('unknownMappingTarget', { name: String(definition.name), target, model: model.name }));
      }
      for (const step of (typeof field === 'string' ? undefined : field.transform) ?? []) {
        const issue = transformIssue(step);
        if (issue) error(issue.rule, issue.wording);
      }
    }
  });

  // Alone, a model does not tell whether a field type makes its last properties immutable
  const mayBeValue =
    !expansion &&
    properties.length > 0 &&
    properties.every((p) => propertyIsImmutable(p) || !(BUILTIN_FIELD_TYPES.has(p.type) || isModelReference(p.type) || isEmbeddedValue(p.type)));
  if (classifyModel(model) === 'entity' && !mayBeValue && !properties.some((p) => p.key)) {
    errors.push(worded('key', 'required', say('required.key', { model: model.name })));
  }

  return errors;
}

/**
 * Validates a domain model definition, throwing a {@link DrefValidationError}
 * when it is invalid.
 */
export function validateModelOrThrow(model: DomainModel): void {
  throwIfInvalid(validateModel(model));
}

/**
 * Validates a full domain document: the domain's own attributes, its scopes and field types,
 * and each model with everything it gets from them, from the models it refers to and from the
 * value models it holds. The specification lists every error (§5.6). None hides another, but
 * for `shape`: of a document that has a text where a list belongs, nothing else can be told.
 * An attribute that DRef does not have, such as a misspelled one, is an `unknownAttribute` warning.
 */
export function validateDomain(domain: DomainDocument): ValidationResult {
  return toResult(locateErrors(domain), unknownAttributes(domain));
}

/**
 * The errors of {@link validateDomain}, each with the scope, the model, the property or the
 * mapping it is about, by its position in the document: for a designer that shows an error
 * where it is.
 */
export function locateErrors(domain: DomainDocument): DocumentError[] {
  if (!isObject(domain)) {
    return [worded('domain', 'required', say('required.domain'))];
  }
  const wrongShape = shapeErrors(domain);
  if (wrongShape.length > 0) return wrongShape; // what it means cannot be told
  const fieldTypes = expandFieldTypes(domain);
  const expansion = expandModels(domain, fieldTypes.resolved);
  return [
    ...domainErrors(domain),
    ...fieldTypeErrors(domain, fieldTypes.loops),
    ...expansion.models.flatMap((model, index) =>
      modelErrors(model, domain.defaults?.formats, expansion).map((e) => ({ ...e, model: index }))
    ),
    ...linkErrors(domain, expansion),
    ...relationErrors(expansion)
  ];
}

/** The errors of the domain's own attributes and of its scopes. */
function domainErrors(domain: DomainDocument): DocumentError[] {
  const errors: DocumentError[] = extensionErrors(domain.extensions, 'extensions');

  if (!hasText(domain.name)) {
    errors.push(worded('name', 'required', say('required.domainName')));
  }

  const formats = domain.defaults?.formats ?? {};
  for (const slot of ['date', 'time', 'dateTime'] as const) {
    if (formats[slot] != null && !hasText(formats[slot])) {
      errors.push(
        worded(`defaults.formats.${slot}`, 'pattern', say('pattern.format', { slot, got: String(formats[slot]) }))
      );
    }
  }

  const names = new Set<string>();
  (domain.scopes ?? []).forEach((declared, scope) => {
    const name = declared?.name ?? '';
    if (!SCOPE_NAME_REGEX.test(name)) {
      errors.push({
        ...worded(`scopes[${name}]`, 'pattern', say('pattern.scopeName')),
        scope
      });
    }
    if (names.has(name)) {
      errors.push({ ...worded(`scopes[${name}]`, 'duplicateScope', say('duplicateScope', { name })), scope });
    }
    names.add(name);
  });
  return errors;
}

/** The errors of what a host keeps in the domain, a model or a property: one for each block (specification §5.5). */
function extensionErrors(extensions: Record<string, unknown> | undefined, field: string): ValidationError[] {
  return Object.entries(extensions ?? {}).flatMap(([key, block]) => {
    if (!EXTENSION_KEY_REGEX.test(key)) {
      return worded(field, 'extensionFormat', say('extensionFormat.key', { key }));
    }
    if (key.startsWith('dref.')) {
      return worded(field, 'extensionFormat', say('extensionFormat.reserved', { key }));
    }
    return isObject(block) ? [] : worded(field, 'extensionFormat', say('extensionFormat.object', { key, got: kindOf(block) }));
  });
}

/** The errors of the domain's declared field types (`defaults.fields`); `loops` are those that lead back to themselves. */
function fieldTypeErrors(domain: DomainDocument, loops: Set<string>): ValidationError[] {
  const errors: ValidationError[] = [];
  const declared = domain.defaults?.fields ?? {};
  for (const [name, fieldType] of Object.entries(declared)) {
    const error = (rule: string, wording: Wording): void => {
      errors.push(worded(`defaults.fields.${name}`, rule, wording));
    };
    if (!FIELD_TYPE_NAME_REGEX.test(name)) {
      error('pattern', say('pattern.fieldTypeName'));
    }
    if (BUILTIN_FIELD_TYPES.has(name)) {
      error('shadowBuiltin', say('shadowBuiltin', { name }));
    }
    const base = fieldType?.type;
    if (base == null) {
      error('required', say('required.baseType', { name }));
    } else if (loops.has(name)) {
      error('fieldTypeCycle', say('fieldTypeCycle', { name, base }));
    } else if (!BUILTIN_FIELD_TYPES.has(base) && !Object.hasOwn(declared, base)) {
      error('unknownFieldType', say('unknownFieldType.base', { name, base }));
    }
    for (const rule of getRules(fieldType)) {
      const wrongParam = paramIssue(rule);
      if (wrongParam) error('param', wrongParam);
      // Whether the sibling is there is up to each property of this type
      if (rule.param === '$') error('fieldRef', say('fieldRef.fieldType', { rule: rule.type, name }));
    }
  }
  return errors;
}

/** The errors of what each model and property is to the rest of the domain: its name, scope, types and values. */
function linkErrors(domain: DomainDocument, { models, byName }: ModelExpansion): DocumentError[] {
  const errors: DocumentError[] = [];
  const scopes = new Set((domain.scopes ?? []).map((s) => s?.name));
  const embedding = measureEmbedding(byName);
  const held = new Set(models.flatMap((m) => m.properties).flatMap((p) => p.embeddedModelName ?? []));
  const names = new Set<string>();

  models.forEach((expanded, model) => {
    const label = expanded.name ?? '(unnamed)';
    const onModel = (rule: string, wording: Wording): void => {
      errors.push({ ...worded(label, rule, wording), model });
    };

    if (names.has(expanded.name)) {
      onModel('duplicateModel', say('duplicateModel', { name: label }));
    }
    names.add(expanded.name);

    if (expanded.scope != null && !scopes.has(expanded.scope)) {
      onModel('unknownScope', say('unknownScope', { model: label, scope: expanded.scope }));
    }

    for (const e of extensionErrors(expanded.extensions, label)) errors.push({ ...e, model });

    // Who writes a value and whether it is stored is said where it is held, never inside
    const isHeldValue = held.has(expanded.name) && classifyModel(expanded) === 'value';
    if (isHeldValue && expanded.authority != null) {
      onModel('embeddedValueAuthority', say('embeddedValueAuthority.model', { name: label }));
    }
    if (isHeldValue && expanded.ephemeral != null) {
      onModel('embeddedValueEphemeral', say('embeddedValueEphemeral.model', { name: label }));
    }

    const size = embedding.sizeOf(expanded);
    if (size > MAX_OPENED_PROPERTIES && expanded.properties.some((p) => p.embeddedModel)) {
      onModel('embeddedValueTooLarge', say('embeddedValueTooLarge', { name: label, max: MAX_OPENED_PROPERTIES }));
    }

    // The type as the document writes it: a reference that is expanded has the type of its key
    const written = domain.models?.[model]?.properties ?? [];
    expanded.properties.forEach((prop, property) => {
      const path = `${label}.${prop.name}`;
      const onProperty = (rule: string, wording: Wording): void => {
        errors.push({ ...worded(path, rule, wording), model, property });
      };
      const type = written[property]?.type;

      if (isModelReference(type)) {
        const target = modelReferenceName(type);
        if (!MODEL_NAME_REGEX.test(target)) {
          onProperty('modelReference', say('modelReference', { name: path, type }));
        } else if (!byName.has(target)) {
          onProperty('unknownModelReference', say('unknownModelReference', { name: path, model: target }));
        }
      } else if (isEmbeddedValue(type)) {
        const target = embeddedValueName(type);
        const value = byName.get(target);
        if (!MODEL_NAME_REGEX.test(target)) {
          onProperty('embeddedValue', say('embeddedValue', { name: path, type }));
        } else if (!value) {
          onProperty('unknownEmbeddedValue', say('unknownEmbeddedValue.model', { name: path, model: target }));
        } else {
          const kind = classifyModel(value);
          if (kind !== 'value') {
            onProperty('embeddedValueNotValue', say('embeddedValueNotValue', { name: path, model: target, kind: say(`modelKind.${kind}`) }));
          }
          if (embedding.onLoop(expanded.name, target)) {
            onProperty('embeddedValueCycle', say('embeddedValueCycle', { name: path, model: target, holder: label }));
          }
        }
      } else if (!BUILTIN_FIELD_TYPES.has(type) && !Object.hasOwn(domain.defaults?.fields ?? {}, type)) {
        onProperty('unknownFieldType', say('unknownFieldType.property', { name: path, type: String(type) }));
      }

      if (isHeldValue && prop.authority != null) {
        onProperty('embeddedValueAuthority', say('embeddedValueAuthority.property', { name: path }));
      }
      if (isHeldValue && prop.ephemeral != null) {
        onProperty('embeddedValueEphemeral', say('embeddedValueEphemeral.property', { name: path }));
      }
      for (const e of extensionErrors(prop.extensions, path)) errors.push({ ...e, model, property });
    });
  });
  return errors;
}

/** The errors of relations across models: the target's key, and names that are taken, whatever their case. */
function relationErrors({ models, byName }: ModelExpansion): DocumentError[] {
  const errors: DocumentError[] = [];
  const claimed = new Map<string, Map<string, Wording>>();
  for (const [name, model] of byName) {
    const taken = new Map<string, Wording>();
    for (const prop of model.properties) {
      const lower = String(prop.name).toLowerCase();
      if (!taken.has(lower)) taken.set(lower, say('taken.property', { name: prop.name }));
    }
    claimed.set(name, taken);
  }
  models.forEach((owner, model) => {
    if (byName.get(owner.name) !== owner) return; // an earlier model has this name
    owner.properties.forEach((prop, property) => {
      const target = prop.relation && prop.referenceModelName ? byName.get(prop.referenceModelName) : undefined;
      if (!prop.relation || !target) return;
      const path = `${owner.name}.${prop.name}`;
      const error = (rule: string, wording: Wording): void => {
        errors.push({ ...worded(path, rule, wording), model, property });
      };
      const asName = prop.relation.as?.trim();
      const invName = prop.relation.inverse?.trim();
      const keyCount = target.properties.filter((p) => p.key).length;
      if ((asName || invName) && keyCount !== 1) {
        error('relationTargetKey', say('relationTargetKey', { model: target.name, count: keyCount }));
      }
      const claim = (name: string | undefined, on: DomainModel, which: 'as' | 'inverse', claimedBy: Wording): void => {
        if (!isValidRelationName(name)) return;
        const taken = claimed.get(on.name)!;
        const lower = name.toLowerCase();
        if (taken.has(lower)) {
          error('relationNameCollision', say(`relationNameCollision.${which}`, { name, model: on.name, taken: taken.get(lower)! }));
        } else {
          taken.set(lower, claimedBy);
        }
      };
      claim(asName, owner, 'as', say('taken.relation', { name: `${path}.as` }));
      claim(invName, target, 'inverse', say('taken.inverse', { name: path }));
    });
  });
  return errors;
}

// Records (specification §5.3) -------------------------------------------------------------------

/** What a check of a record has found so far. */
interface Findings {
  errors: ValidationError[];
  warnings: ValidationError[];
}

function finish({ errors, warnings }: Findings, onInvalid?: (result: ValidationResult) => void): ValidationResult {
  const result = { isValid: errors.length === 0, errors, warnings };
  if (!result.isValid && onInvalid) {
    onInvalid(result);
  }
  return result;
}

/** Records what a rule says against a value, when it says something, at the severity of the rule. */
function applyRule(rule: DrefRule, wording: Wording | null, field: string, { errors, warnings }: Findings): void {
  if (wording !== null) (rule.severity === 'warn' ? warnings : errors).push(worded(field, rule.type, wording));
}

/**
 * Validates a full record instance against a domain model (one of `resolveModels`, so that
 * field types, references and embedded values are checked too). What the record holds beyond
 * the model is ignored. The ephemeral properties of a stored record are left out by
 * validating it against `durableModel(model)`.
 *
 * Give the domain's `defaults.formats` when it has any: they say how a date or time is written.
 */
export function validateInstance(
  data: Record<string, any>,
  model: DomainModel,
  onInvalid?: (result: ValidationResult) => void,
  formats?: Formats
): ValidationResult {
  const found: Findings = { errors: [], warnings: [] };
  checkRecord(data, model, formats, found);
  return finish(found, onInvalid);
}

/** Checks a whole record; `mayBeUnset` tells the properties that need not be there although the model asks for them. */
function checkRecord(
  data: Record<string, any>,
  model: DomainModel,
  formats: Formats | undefined,
  found: Findings,
  mayBeUnset?: (property: DrefProperty) => boolean
): void {
  if (!isObject(data)) {
    found.errors.push(worded(model.name, 'required', say('required.record')));
    return;
  }
  checkProperties(data, model, '', formats, found, mayBeUnset);
}

/** Checks each property of a model in the object that holds it; `path` is where that object is. */
function checkProperties(
  data: Record<string, any>,
  model: DomainModel,
  path: string,
  formats: Formats | undefined,
  found: Findings,
  mayBeUnset?: (property: DrefProperty) => boolean
): void {
  const properties = model.properties ?? [];
  for (const property of properties) {
    const value = readValue(data, property.name);
    if (mayBeUnset?.(property) && isUnset(value, property)) continue;
    const own = getRules(property);
    const rules = own.some((rule) => isFieldRef(rule.param)) ? own.flatMap((rule) => withSibling(rule, properties, data) ?? []) : own;
    checkProperty(value, property, rules, path + property.name, formats, found);
  }
}

/** Whether a property has no value: absent, null, or an empty text where a text would stand. */
function isUnset(value: unknown, property: DrefProperty): boolean {
  return value === undefined || value === null || (value === '' && !property.list && !isEmbeddedValue(property.type));
}

/** Checks one property, with the given rules in place of its own: a parameter that names a sibling is its value here. */
function checkProperty(
  value: any,
  property: DrefProperty,
  rules: DrefRule[],
  field: string,
  formats: Formats | undefined,
  found: Findings
): void {
  if (isUnset(value, property)) {
    if (property.required) {
      found.errors.push(worded(field, 'required', say('required.field', { field })));
    } else if (value !== '') {
      for (const rule of rules) {
        if (rule.type === 'notNull') applyRule(rule, say('notNull', { field }), field, found);
      }
    }
    return;
  }
  if (!property.list) {
    checkValue(value, property, rules, field, formats, found);
    return;
  }
  if (!Array.isArray(value)) {
    found.errors.push(worded(field, 'type', say('type.list', { field })));
    return;
  }
  for (const rule of rules) {
    if (isListRule(rule.type)) applyRule(rule, ruleIssue(rule, value), field, found);
  }
  value.forEach((element, i) => checkValue(element, property, rules, `${field}[${i}]`, formats, found));
}

/** Checks a value that is there, or one element of a list: its type, then its rules or what it holds. */
function checkValue(
  value: any,
  property: DrefProperty,
  rules: DrefRule[],
  field: string,
  formats: Formats | undefined,
  found: Findings
): void {
  if (isEmbeddedValue(property.type)) {
    if (!isObject(value)) {
      found.errors.push(worded(field, 'type', say('type.embeddedValue', { type: property.type, got: kindOf(value) })));
    } else if (!property.embeddedModel) {
      found.errors.push(worded(field, 'unknownEmbeddedValue', say('unknownEmbeddedValue.record', { type: property.type })));
    } else {
      checkProperties(value, property.embeddedModel, `${field}.`, formats, found);
    }
    return;
  }
  const mismatch = typeIssue(value, property.type, formats);
  if (mismatch) {
    found.errors.push(worded(field, mismatch.rule, mismatch.wording));
    return;
  }
  const written = value instanceof Date ? writeDateObject(value, property.type, formats) : value;
  for (const rule of rules) {
    if (!isListRule(rule.type)) applyRule(rule, ruleIssue(rule, written), field, found);
  }
}

/**
 * Why a value is not one of a builtin field type, or null when it is. A `Date`, `Time` or `DateTime`
 * is a text in the domain's format (the ISO form without one) or a JavaScript `Date`; when the
 * domain declares an `epoch` or `epochMillis` format for it, a whole number stands for the text,
 * and anything else is a `format` error. Another type
 * than a builtin, on a model that is not resolved, tells nothing about its values.
 */
function typeIssue(value: any, type: string, formats?: Formats): { rule: 'type' | 'format'; wording: Wording } | null {
  const expected = (code: MessageCode) => ({ rule: 'type' as const, wording: say(code, { got: kindOf(value) }) });
  const slot = formatSlot(type);
  if (slot) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return null;
    const format = formatOf(slot, formats);
    if (value === null || value instanceof Date || !isEpochFormat(format)) {
      if (typeof value !== 'string') return expected('type.date');
      // `readDate` lets blanks around a date pass; a value of a record is exactly its format
      if (value === trimBlanks(value) && readDate(value, format) !== null) return null;
      return { rule: 'format', wording: say('format.date', { value, format }) };
    }
    if (Number.isInteger(value)) return null;
    const got = typeof value === 'number' ? value : kindOf(value);
    return { rule: 'format', wording: say(format === 'epochMillis' ? 'format.epochMillis' : 'format.epoch', { got }) };
  }
  switch (type) {
    case 'String':
      return typeof value === 'string' ? null : expected('type.string');
    case 'Number':
      return Number.isFinite(value) ? null : expected('type.number');
    case 'Integer':
      // A whole number, not a class: the value is a number with no fractional
      // part, which is what regl's INTEGER target type checks.
      if (!Number.isFinite(value)) return expected('type.integer');
      return Number.isInteger(value) ? null : { rule: 'type', wording: say('type.whole') };
    case 'Boolean':
      return typeof value === 'boolean' ? null : expected('type.boolean');
    default:
      return null;
  }
}

/**
 * Validates a record instance written by a specific principal
 * ({@code writer}: {@code 'client'} | {@code 'internal'} | {@code 'external'}).
 * Runs the full authority-agnostic instance validation, then additionally fails
 * every property present in the payload, also as `null`, whose effective authority (its own,
 * falling back to the model's) does not match the writer. Properties the
 * payload does not set are unrestricted. A value is written whole, under the authority of the
 * property that holds it.
 *
 * With the `previous` state of the record, only the properties that change count, and one that
 * is `immutable` must not. With `requireUnowned` false, a property of another writer need not be
 * there: a gateway can check what a client sends before the server adds its own part.
 */
export function validateWrite(
  data: Record<string, any>,
  model: DomainModel,
  writer: ModelAuthority | null,
  onInvalid?: (result: ValidationResult) => void,
  formats?: Formats,
  previous?: Record<string, any> | null,
  requireUnowned = true
): ValidationResult {
  const found: Findings = { errors: [], warnings: [] };
  const isUnowned = (property: DrefProperty): boolean => !!writer && effectiveAuthority(property, model) !== writer;
  checkRecord(data, model, formats, found, requireUnowned ? undefined : isUnowned);

  for (const property of isObject(data) ? (model.properties ?? []) : []) {
    const { name } = property;
    const value = readValue(data, name);
    const changed = previous ? !equalValues(readValue(previous, name) ?? null, value ?? null) : value !== undefined;
    if (!changed) continue;
    if (isUnowned(property)) {
      const wording = say('authority', { name, authority: String(effectiveAuthority(property, model)), writer: String(writer) });
      found.errors.push(worded(name, 'authority', wording));
    }
    if (previous && propertyIsImmutable(property)) {
      found.errors.push(worded(name, 'immutable', say('immutable', { name })));
    }
  }
  return finish(found, onInvalid);
}

/**
 * Validates a record instance written by a specific principal, throwing a
 * {@link DrefValidationError} when it does not pass.
 */
export function validateWriteOrThrow(
  data: Record<string, any>,
  model: DomainModel,
  writer: ModelAuthority | null,
  formats?: Formats,
  previous?: Record<string, any> | null,
  requireUnowned = true
): void {
  throwIfInvalid(validateWrite(data, model, writer, undefined, formats, previous, requireUnowned));
}

/**
 * Validates a full record instance against a domain model, throwing a
 * {@link DrefValidationError} when validation does not pass.
 */
export function validateInstanceOrThrow(data: Record<string, any>, model: DomainModel, formats?: Formats): void {
  throwIfInvalid(validateInstance(data, model, undefined, formats));
}

/**
 * Validates an individual property value against its declared rules. A rule that names a
 * sibling is skipped: only a record has siblings.
 */
export function validateProperty(value: any, property: DrefProperty, formats?: Formats): ValidationResult {
  const found: Findings = { errors: [], warnings: [] };
  const rules = getRules(property).filter((rule) => !isFieldRef(rule.param));
  checkProperty(value, property, rules, property.name, formats, found);
  return finish(found);
}

/**
 * Validates an individual property value, throwing a {@link DrefValidationError}
 * when validation does not pass.
 */
export function validatePropertyOrThrow(value: any, property: DrefProperty, formats?: Formats): void {
  throwIfInvalid(validateProperty(value, property, formats));
}
