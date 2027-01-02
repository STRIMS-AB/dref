import type {
  DocumentError,
  DomainDocument,
  DomainModel,
  DrefProperty,
  DrefRule,
  Formats,
  ModelAuthority,
  ValidationError,
  ValidationResult
} from './types.js';
import { formatOf, formatSlot, isEpochFormat, readDate, writeDateObject } from './dates.js';
import { hasValidDisplaySyntax, referencedDisplayProperties } from './display.js';
import { MAX_OPENED_PROPERTIES, measureEmbedding } from './embedding.js';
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
import { equalValues, hasText, isObject, readValue, valueKind, trimBlanks } from './values.js';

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
    errors: errors.map(({ field, rule, message }) => ({ field, rule, message })),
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
    errors.push(
      errorIssue('name', 'pattern', "Model name must be PascalCase alphanumeric (e.g. 'Customer', 'PaymentIntent').")
    );
  }

  if (model.scope != null && !SCOPE_NAME_REGEX.test(model.scope)) {
    errors.push(
      errorIssue('scope', 'pattern', "Model scope must be a lowercase kebab-case scope identifier (e.g. 'catalog', 'orders').")
    );
  }

  if (hasText(model.ttl) && !isValidTtl(model.ttl)) {
    errors.push(
      errorIssue('ttl', 'pattern', "Model ttl must be a positive integer followed by s, m, h, d, M, or y (e.g. '30d', '24h').")
    );
  }

  const min = model.count?.min ?? 0;
  const max = model.count?.max ?? Infinity;
  if (min < 0) {
    errors.push(errorIssue('count', 'greaterThanOrEqual', 'count.min must be non-negative.'));
  }
  if (max < 0) {
    errors.push(errorIssue('count', 'range', 'count.max must be non-negative.'));
  } else if (min > max) {
    errors.push(errorIssue('count', 'range', `count.min (${min}) cannot exceed count.max (${max}).`));
  }

  const names = new Set<string>();
  properties.forEach((prop, property) => {
    const error = (rule: string, message: string): void => {
      errors.push({ ...errorIssue(prop.name, rule, message), property });
    };

    if (names.has(prop.name)) {
      error('duplicateProperty', `Duplicate property name in model: ${prop.name}`);
    }
    names.add(prop.name);

    if (prop.key && isEmbeddedValue(prop.type)) {
      error('embeddedValueKey', `Property '${prop.name}' holds a value '${prop.type}' and cannot be a key.`);
    }

    // A key that is not stored leaves records without one, unless nothing of the model is stored
    if (prop.key && effectiveEphemeral(prop, model) && !(model.ephemeral && properties.every((p) => p.ephemeral !== false))) {
      error('ephemeralKey', `Key '${prop.name}' is ephemeral, but other properties are stored, and what is stored needs its key.`);
    }

    if (prop.relation) {
      if (!isModelReference(prop.type) && !prop.referenceModelName) {
        error('invalidRelation', `Property '${prop.name}' declares a relation but its type is not a '#Model' reference.`);
      } else {
        const { as, inverse } = prop.relation;
        if (hasText(as) && !isValidRelationName(as.trim())) {
          error('invalidRelationName', `Relation name '${as}' is invalid.`);
        }
        if (hasText(inverse) && !isValidRelationName(inverse.trim())) {
          error('invalidRelationName', `Inverse relation name '${inverse}' is invalid.`);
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
      if (cannotRun) error(cannotRun.rule, cannotRun.message);
      const wrongRef = isFieldRef(rule.param) ? fieldRefIssue(rule, prop, properties) : null;
      if (wrongRef && (own || wrongRef.rule !== 'fieldRef')) error(wrongRef.rule, wrongRef.message);
    });
  });

  // Where a path leads. Alone, a model does not tell what is inside the values it holds.
  const leadsNowhere = (path: string): boolean => {
    const found = followPath(model, path);
    return !found || (!!expansion && !found.property);
  };

  if (!hasValidDisplaySyntax(model.display)) {
    errors.push(errorIssue('display', 'pattern', `Model display template has unbalanced or empty braces: ${model.display}`));
  } else {
    for (const name of referencedDisplayProperties(model.display)) {
      if (leadsNowhere(name)) {
        errors.push(errorIssue('display', 'unknownDisplayProperty', `Model display references unknown property '${name}'.`));
      } else if (isEmbeddedValue(followPath(model, name)?.property?.type)) {
        errors.push(
          errorIssue('display', 'embeddedValueDisplay', `Model display names '${name}', which holds a value: name a property inside it.`)
        );
      }
    }
  }

  (model.mapsFrom ?? []).forEach((definition, mapping) => {
    const error = (rule: string, message: string): void => {
      errors.push({ ...errorIssue(`mapsFrom.${definition.name}`, rule, message), mapping });
    };
    for (const e of validateMappingDefinition(definition).errors) errors.push({ ...e, mapping });
    for (const field of definition.fields ?? []) {
      const target = mappingTarget(field);
      if (hasText(target) && leadsNowhere(target)) {
        error('unknownMappingTarget', `Mapping '${definition.name}' targets unknown property '${target}' on model '${model.name}'.`);
      }
      for (const step of (typeof field === 'string' ? undefined : field.transform) ?? []) {
        const issue = transformIssue(step);
        if (issue) error(issue.rule, issue.message);
      }
    }
  });

  // Alone, a model does not tell whether a field type makes its last properties immutable
  const mayBeValue =
    !expansion &&
    properties.length > 0 &&
    properties.every((p) => propertyIsImmutable(p) || !(BUILTIN_FIELD_TYPES.has(p.type) || isModelReference(p.type) || isEmbeddedValue(p.type)));
  if (classifyModel(model) === 'entity' && !mayBeValue && !properties.some((p) => p.key)) {
    errors.push(errorIssue('key', 'required', `Entity model '${model.name}' must declare at least one key property.`));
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
    return [errorIssue('domain', 'required', 'Domain document must be a non-null object.')];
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
    errors.push(errorIssue('name', 'required', 'Domain document must have a name.'));
  }

  const formats = domain.defaults?.formats ?? {};
  for (const slot of ['date', 'time', 'dateTime'] as const) {
    if (formats[slot] != null && !hasText(formats[slot])) {
      errors.push(
        errorIssue(
          `defaults.formats.${slot}`,
          'pattern',
          `defaults.formats.${slot} must be a non-empty format string, got '${formats[slot]}'.`
        )
      );
    }
  }

  const names = new Set<string>();
  (domain.scopes ?? []).forEach((declared, scope) => {
    const name = declared?.name ?? '';
    if (!SCOPE_NAME_REGEX.test(name)) {
      errors.push({
        ...errorIssue(`scopes[${name}]`, 'pattern', "Each scope must have a lowercase kebab-case name (e.g. 'catalog', 'orders')."),
        scope
      });
    }
    if (names.has(name)) {
      errors.push({ ...errorIssue(`scopes[${name}]`, 'duplicateScope', `Duplicate scope name: ${name}`), scope });
    }
    names.add(name);
  });
  return errors;
}

/** The errors of what a host keeps in the domain, a model or a property: one for each block (specification §5.5). */
function extensionErrors(extensions: Record<string, unknown> | undefined, field: string): ValidationError[] {
  return Object.entries(extensions ?? {}).flatMap(([key, block]) => {
    if (!EXTENSION_KEY_REGEX.test(key)) {
      return errorIssue(field, 'extensionFormat', `Extension key '${key}' must be '<owner>.<name>' in lowercase letters, digits and hyphens (e.g. 'acme.storage').`);
    }
    if (key.startsWith('dref.')) {
      return errorIssue(field, 'extensionFormat', `Extension key '${key}' starts with 'dref.', which is reserved for the DRef specification.`);
    }
    return isObject(block) ? [] : errorIssue(field, 'extensionFormat', `Extension '${key}' must be an object, got ${valueKind(block)}.`);
  });
}

/** The errors of the domain's declared field types (`defaults.fields`); `loops` are those that lead back to themselves. */
function fieldTypeErrors(domain: DomainDocument, loops: Set<string>): ValidationError[] {
  const errors: ValidationError[] = [];
  const declared = domain.defaults?.fields ?? {};
  for (const [name, fieldType] of Object.entries(declared)) {
    const error = (rule: string, message: string): void => {
      errors.push(errorIssue(`defaults.fields.${name}`, rule, message));
    };
    if (!FIELD_TYPE_NAME_REGEX.test(name)) {
      error('pattern', "Domain field type names must be identifiers matching [a-zA-Z][a-zA-Z0-9_]* (no '#' prefix).");
    }
    if (BUILTIN_FIELD_TYPES.has(name)) {
      error('shadowBuiltin', `Domain field type '${name}' shadows a builtin field type.`);
    }
    const base = fieldType?.type;
    if (base == null) {
      error('required', `Domain field type '${name}' must declare a base 'type'.`);
    } else if (loops.has(name)) {
      error('fieldTypeCycle', `Domain field type '${name}' builds on '${base}', which leads back to '${name}'.`);
    } else if (!BUILTIN_FIELD_TYPES.has(base) && !Object.hasOwn(declared, base)) {
      error('unknownFieldType', `Domain field type '${name}' references unknown field type '${base}'.`);
    }
    for (const rule of getRules(fieldType)) {
      const wrongParam = paramIssue(rule);
      if (wrongParam) error('param', wrongParam);
      // Whether the sibling is there is up to each property of this type
      if (rule.param === '$') error('fieldRef', `Rule '${rule.type}' of field type '${name}' has an empty field reference.`);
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
    const onModel = (rule: string, message: string): void => {
      errors.push({ ...errorIssue(label, rule, message), model });
    };

    if (names.has(expanded.name)) {
      onModel('duplicateModel', `Duplicate model name within domain: ${label}`);
    }
    names.add(expanded.name);

    if (expanded.scope != null && !scopes.has(expanded.scope)) {
      onModel('unknownScope', `Model '${label}' references unknown scope '${expanded.scope}'.`);
    }

    for (const e of extensionErrors(expanded.extensions, label)) errors.push({ ...e, model });

    // Who writes a value and whether it is stored is said where it is held, never inside
    const isHeldValue = held.has(expanded.name) && classifyModel(expanded) === 'value';
    if (isHeldValue && expanded.authority != null) {
      onModel('embeddedValueAuthority', `Value model '${label}' declares an authority: the property that holds the value says who writes it.`);
    }
    if (isHeldValue && expanded.ephemeral != null) {
      onModel('embeddedValueEphemeral', `Value model '${label}' declares 'ephemeral': the property that holds the value says whether it is stored.`);
    }

    const size = embedding.sizeOf(expanded);
    if (size > MAX_OPENED_PROPERTIES && expanded.properties.some((p) => p.embeddedModel)) {
      onModel(
        'embeddedValueTooLarge',
        `Model '${label}' has more than ${MAX_OPENED_PROPERTIES} properties when the values it holds are opened out.`
      );
    }

    // The type as the document writes it: a reference that is expanded has the type of its key
    const written = domain.models?.[model]?.properties ?? [];
    expanded.properties.forEach((prop, property) => {
      const path = `${label}.${prop.name}`;
      const onProperty = (rule: string, message: string): void => {
        errors.push({ ...errorIssue(path, rule, message), model, property });
      };
      const type = written[property]?.type;

      if (isModelReference(type)) {
        const target = modelReferenceName(type);
        if (!MODEL_NAME_REGEX.test(target)) {
          onProperty('modelReference', `Property '${path}' has an invalid model reference '${type}' (expected '#ModelName' with an upper-case model name).`);
        } else if (!byName.has(target)) {
          onProperty('unknownModelReference', `Property '${path}' references unknown model '#${target}' (declare the model in this domain).`);
        }
      } else if (isEmbeddedValue(type)) {
        const target = embeddedValueName(type);
        const value = byName.get(target);
        if (!MODEL_NAME_REGEX.test(target)) {
          onProperty('embeddedValue', `Property '${path}' has an invalid embedded value '${type}' (expected '@ModelName' with an upper-case model name).`);
        } else if (!value) {
          onProperty('unknownEmbeddedValue', `Property '${path}' holds unknown value model '@${target}' (declare the model in this domain).`);
        } else {
          const kind = classifyModel(value);
          if (kind !== 'value') {
            onProperty('embeddedValueNotValue', `Property '${path}' holds '@${target}', which is ${kind === 'entity' || kind === 'event' ? 'an' : 'a'} ${kind}: a value model has only immutable properties, and no key.`);
          }
          if (embedding.onLoop(expanded.name, target)) {
            onProperty('embeddedValueCycle', `Property '${path}' holds '@${target}', which leads back to '${label}': a value cannot hold itself.`);
          }
        }
      } else if (!BUILTIN_FIELD_TYPES.has(type) && !Object.hasOwn(domain.defaults?.fields ?? {}, type)) {
        onProperty('unknownFieldType', `Property '${path}' references unknown field type '${type}' (declare it under defaults.fields or use a builtin type).`);
      }

      if (isHeldValue && prop.authority != null) {
        onProperty('embeddedValueAuthority', `Property '${path}' of a value declares an authority: the property that holds the value says who writes it.`);
      }
      if (isHeldValue && prop.ephemeral != null) {
        onProperty('embeddedValueEphemeral', `Property '${path}' of a value declares 'ephemeral': the property that holds the value says whether it is stored.`);
      }
      for (const e of extensionErrors(prop.extensions, path)) errors.push({ ...e, model, property });
    });
  });
  return errors;
}

/** The errors of relations across models: the target's key, and names that are taken, whatever their case. */
function relationErrors({ models, byName }: ModelExpansion): DocumentError[] {
  const errors: DocumentError[] = [];
  const claimed = new Map<string, Map<string, string>>();
  for (const [name, model] of byName) {
    const taken = new Map<string, string>();
    for (const prop of model.properties) {
      const lower = String(prop.name).toLowerCase();
      if (!taken.has(lower)) taken.set(lower, `property '${prop.name}'`);
    }
    claimed.set(name, taken);
  }
  models.forEach((owner, model) => {
    if (byName.get(owner.name) !== owner) return; // an earlier model has this name
    owner.properties.forEach((prop, property) => {
      const target = prop.relation && prop.referenceModelName ? byName.get(prop.referenceModelName) : undefined;
      if (!prop.relation || !target) return;
      const path = `${owner.name}.${prop.name}`;
      const error = (rule: string, message: string): void => {
        errors.push({ ...errorIssue(path, rule, message), model, property });
      };
      const asName = prop.relation.as?.trim();
      const invName = prop.relation.inverse?.trim();
      const keyCount = target.properties.filter((p) => p.key).length;
      if ((asName || invName) && keyCount !== 1) {
        error('relationTargetKey', `Relation target model '${target.name}' must declare exactly one key property (found ${keyCount}).`);
      }
      const claim = (name: string | undefined, on: DomainModel, what: string, claimedBy: string): void => {
        if (!isValidRelationName(name)) return;
        const taken = claimed.get(on.name)!;
        const lower = name.toLowerCase();
        if (taken.has(lower)) {
          error('relationNameCollision', `${what} '${name}' on '${on.name}' collides with ${taken.get(lower)}.`);
        } else {
          taken.set(lower, claimedBy);
        }
      };
      claim(asName, owner, 'Relation name', `relation '${path}.as'`);
      claim(invName, target, 'Inverse relation name', `inverse relation from '${path}'`);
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
function applyRule(rule: DrefRule, message: string | null, field: string, { errors, warnings }: Findings): void {
  if (message !== null) (rule.severity === 'warn' ? warnings : errors).push(errorIssue(field, rule.type, message));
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
    found.errors.push(errorIssue(model.name, 'required', 'Instance data must be a non-null object.'));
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
      found.errors.push(errorIssue(field, 'required', `Field '${field}' is required.`));
    } else if (value !== '') {
      for (const rule of rules) {
        if (rule.type === 'notNull') applyRule(rule, `Field '${field}' must not be null.`, field, found);
      }
    }
    return;
  }
  if (!property.list) {
    checkValue(value, property, rules, field, formats, found);
    return;
  }
  if (!Array.isArray(value)) {
    found.errors.push(errorIssue(field, 'type', `Field '${field}' must be an array.`));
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
      found.errors.push(errorIssue(field, 'type', `Expected an embedded '${property.type}' object, got ${valueKind(value)}.`));
    } else if (!property.embeddedModel) {
      found.errors.push(
        errorIssue(field, 'unknownEmbeddedValue', `The value model '${property.type}' is not known here, so the value cannot be checked.`)
      );
    } else {
      checkProperties(value, property.embeddedModel, `${field}.`, formats, found);
    }
    return;
  }
  const mismatch = typeIssue(value, property.type, formats);
  if (mismatch) {
    found.errors.push(errorIssue(field, mismatch.rule, mismatch.message));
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
function typeIssue(value: any, type: string, formats?: Formats): { rule: 'type' | 'format'; message: string } | null {
  const expected = (what: string) => ({ rule: 'type' as const, message: `Expected ${what}, got ${valueKind(value)}.` });
  const slot = formatSlot(type);
  if (slot) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return null;
    const format = formatOf(slot, formats);
    if (value === null || value instanceof Date || !isEpochFormat(format)) {
      if (typeof value !== 'string') return expected('a date/time value');
      // `readDate` lets blanks around a date pass; a value of a record is exactly its format
      if (value === trimBlanks(value) && readDate(value, format) !== null) return null;
      return { rule: 'format', message: `Value '${value}' does not match date format '${format}'.` };
    }
    if (Number.isInteger(value)) return null;
    const unit = format === 'epochMillis' ? 'milliseconds' : 'seconds';
    const got = typeof value === 'number' ? value : valueKind(value);
    return { rule: 'format', message: `Expected an ${format} value (a whole Number of ${unit} since the Unix epoch), got ${got}.` };
  }
  switch (type) {
    case 'String':
      return typeof value === 'string' ? null : expected('a String');
    case 'Number':
      return Number.isFinite(value) ? null : expected('a Number');
    case 'Integer':
      // A whole number, not a class: the value is a number with no fractional
      // part, which is what regl's INTEGER target type checks.
      if (!Number.isFinite(value)) return expected('an Integer');
      return Number.isInteger(value) ? null : { rule: 'type', message: 'Expected a whole number, got a fractional one.' };
    case 'Boolean':
      return typeof value === 'boolean' ? null : expected('a Boolean');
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
      const message = `Property '${name}' is ${effectiveAuthority(property, model)}-authored and cannot be written by '${writer}'.`;
      found.errors.push(errorIssue(name, 'authority', message));
    }
    if (previous && propertyIsImmutable(property)) {
      found.errors.push(errorIssue(name, 'immutable', `Property '${name}' is immutable and cannot be modified.`));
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
