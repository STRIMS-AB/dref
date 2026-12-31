import { catalogRule, type RuleTarget } from './catalog.js';
import { formatSlot, ISO_FORMATS, isEpochType, patternReader } from './dates.js';
import { isEmbeddedValue } from './model.js';
import type { DrefProperty, DrefRule, Formats } from './types.js';
import { canonicalText, givenParam, isObject, plainDigits, readValue } from './values.js';

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
/**
 * Simplified BCP-47 well-formedness: language[-extlang][-script][-region][-variant...](-x-private...).
 * Grandfathered and extension (singleton) subtags are not modelled.
 */
const LANG_TAG_REGEX =
  /^[a-zA-Z]{2,3}(-[a-zA-Z]{3}(-[a-zA-Z]{3}){0,2})?(-[a-zA-Z]{4})?(-[a-zA-Z]{2}|-[0-9]{3})?(-([a-zA-Z0-9]{5,8}|[0-9][a-zA-Z0-9]{3}))*(-x(-[a-zA-Z0-9]{1,8})+)?$/;

/** regl's limit on a `pattern`: its engines refuse a longer one. */
const MAX_PATTERN_LENGTH = 1000;

/** The rules whose parameter counts characters or digits: a whole number. */
const COUNTING_RULES = new Set(['minLength', 'maxLength', 'length', 'precision']);

/** Whether a rule judges a list itself, and not each of its elements. `notNull` asks for the list, too. */
export function isListRule(type: string): boolean {
  return catalogRule(type)?.targetType === 'LIST';
}

// A rule in a document (specification §4.7) ----------------------------------------------------

/** Why the parameter of a rule is not one it takes, or null when it is. A rule regl does not have takes any. */
export function paramIssue({ type, param }: DrefRule): string | null {
  const rule = catalogRule(type);
  if (!rule) return null;
  const got = givenParam(param);
  switch (rule.parameterType) {
    case undefined:
      return param === undefined || param === null ? null : `Rule '${type}' does not accept a parameter.`;
    case 'STRING':
      return typeof param === 'string' && param !== ''
        ? null
        : `Rule '${type}' requires a non-empty string parameter, got ${got}.`;
    case 'NUMBER':
      if (isFieldRef(param)) return null;
      if (COUNTING_RULES.has(type)) {
        return Number.isInteger(param) ? null : `Rule '${type}' requires an integer parameter, got ${got}.`;
      }
      return Number.isFinite(param) ? null : `Rule '${type}' requires a number parameter, got ${got}.`;
    case 'LIST':
      return Array.isArray(param) && param.length > 0 && param.every((v) => typeof v === 'string')
        ? null
        : `Rule '${type}' requires a non-empty array of string values, got ${got}.`;
    case 'OBJECT': {
      if (!isObject(param)) return `Rule '${type}' requires an object parameter { min?, max? }, got ${got}.`;
      for (const bound of ['min', 'max']) {
        if (bound in param && !(Number.isInteger(param[bound]) && param[bound] >= 0)) {
          return `Rule '${type}' requires a whole number from 0 up as its '${bound}'.`;
        }
      }
      return param.min > param.max ? `Rule '${type}' has a 'min' (${param.min}) above its 'max' (${param.max}).` : null;
    }
  }
}

/** The regular expression of a `pattern`, or what is wrong with it. */
function readPattern(pattern: string): RegExp | string {
  if (pattern.length > MAX_PATTERN_LENGTH) return `Regex pattern is longer than ${MAX_PATTERN_LENGTH} characters.`;
  try {
    return new RegExp(pattern);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** What each `pattern` rule was read as, so that a rule is read once and not for each value. */
const readPatterns = new WeakMap<DrefRule, { param: string; pattern: RegExp | string }>();

function patternOf(rule: DrefRule): RegExp | string {
  const known = readPatterns.get(rule);
  if (known && known.param === rule.param) return known.pattern;
  const pattern = readPattern(rule.param);
  readPatterns.set(rule, { param: rule.param, pattern });
  return pattern;
}

/**
 * The kind of value a property holds (each element, on a list), as its rules see it: a
 * temporal value is a text, or a number under an `epoch`/`epochMillis` format. Undefined
 * for a type that is not a builtin.
 */
function valueTarget(type: string, formats?: Formats): RuleTarget | 'INTEGER' | undefined {
  if (formatSlot(type)) return isEpochType(type, formats) ? 'DATETIME' : 'STRING';
  switch (type) {
    case 'String':
      return 'STRING';
    case 'Number':
      return 'NUMBER';
    case 'Integer':
      return 'INTEGER';
    case 'Boolean':
      return 'BOOLEAN';
    default:
      return undefined;
  }
}

/**
 * Why a rule can never run on a property, or null when it can: `unknownRule`, `ruleType` or
 * `rulePattern`. Whether it fits the property's type is judged only when that type is known:
 * a builtin, or an embedded value. `immutable` is DRef's marker, not a rule.
 */
export function ruleCannotRun(
  rule: DrefRule,
  property: DrefProperty,
  formats?: Formats
): { rule: string; message: string } | null {
  const code = String(rule.type);
  if (code === 'immutable') return null;
  const target = catalogRule(code)?.targetType;
  if (!target) {
    return { rule: 'unknownRule', message: `Unknown rule '${code}': regl's catalog has no such rule.` };
  }
  if (isEmbeddedValue(property.type)) {
    return code === 'notNull' || (target === 'LIST' && property.list)
      ? null
      : {
          rule: 'ruleType',
          message: `Property '${property.name}' holds a value '${property.type}' and takes no rule '${code}': put it on a property of the value model.`
        };
  }
  const declared = valueTarget(property.type, formats);
  const fits =
    target === 'LIST'
      ? !!property.list || declared === undefined
      : target === 'ANY' ||
        declared === undefined ||
        target === declared ||
        (target === 'NUMBER' && declared === 'INTEGER');
  if (!fits) {
    return { rule: 'ruleType', message: `Field declares type ${declared} but rule '${code}' targets ${target}.` };
  }
  if (code === 'pattern' && paramIssue(rule) === null && !isFieldRef(rule.param)) {
    const pattern = patternOf(rule);
    if (typeof pattern === 'string') return { rule: 'rulePattern', message: pattern };
  }
  return null;
}

// A rule that names a sibling (specification §4.3) ---------------------------------------------

/** Whether a rule parameter is a cross-field reference ("$fieldName"), the value of a sibling property. */
export function isFieldRef(param: unknown): param is string {
  return typeof param === 'string' && param.startsWith('$');
}

/**
 * Why the parameter "$name" of a rule on a property is wrong, or null when it is not. The first
 * property of that name in `properties` is the one it names.
 */
export function fieldRefIssue(
  rule: DrefRule,
  property: DrefProperty,
  properties: DrefProperty[]
): { rule: string; message: string } | null {
  const name = String(rule.param).slice(1);
  if (name === '') {
    return { rule: 'fieldRef', message: `Rule '${rule.type}' on '${property.name}' has an empty field reference.` };
  }
  if (name === property.name) {
    return {
      rule: 'selfFieldRef',
      message: `Rule '${rule.type}' on '${property.name}' must not reference the property itself.`
    };
  }
  const sibling = properties.find((p) => p?.name === name);
  if (!sibling) {
    return {
      rule: 'unknownFieldRef',
      message: `Rule '${rule.type}' on '${property.name}' references unknown property '${name}'.`
    };
  }
  const takes = catalogRule(rule.type)?.parameterType;
  if (takes !== 'NUMBER' && takes !== 'STRING') return null;
  const expected = takes === 'NUMBER' ? 'Number' : 'String';
  const known = isEmbeddedValue(sibling.type) || valueTarget(sibling.type) !== undefined;
  if (!sibling.list && (!known || sibling.type === expected)) return null;
  const held = sibling.list ? 'is a list' : `is of type ${sibling.type}`;
  return {
    rule: 'fieldRefType',
    message: `Rule '${rule.type}' expects a ${expected} parameter, but property '${name}' ${held}.`
  };
}

/**
 * A rule with the value of the sibling it names in place of its parameter. Null when the rule is
 * skipped: the sibling is unset or not in the model, or what it holds cannot be the parameter.
 */
export function withSibling(rule: DrefRule, properties: DrefProperty[], record: Record<string, any>): DrefRule | null {
  if (!isFieldRef(rule.param)) return rule;
  const name = rule.param.slice(1);
  const param = properties.some((p) => p.name === name) ? readValue(record, name) : undefined;
  const fits =
    catalogRule(rule.type)?.parameterType === 'NUMBER'
      ? typeof param === 'number' && paramIssue({ ...rule, param }) === null
      : typeof param === 'string' && param !== '' && (rule.type !== 'pattern' || typeof readPattern(param) !== 'string');
  return fits ? { ...rule, param } : null;
}

// A rule against a value -----------------------------------------------------------------------

const ISO_DATETIME_VALUE = /^\d{4}-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;

/**
 * Whether a value is written in the ISO form of a `DateTime`, as the Java validator reads
 * it: the fields within their ranges, and nothing after 24:00:00, the end of a day.
 */
function inIsoDateTimeForm(value: string): boolean {
  const m = ISO_DATETIME_VALUE.exec(value);
  if (!m) return false;
  const [month, day, hour, minute, second] = m.slice(1, 6).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || minute > 59 || second > 59) return false;
  return hour < 24 || (hour === 24 && minute === 0 && second === 0 && !/[1-9]/.test(m[6] ?? ''));
}

function inDateFormat(value: string, format: string): boolean {
  switch (format) {
    case 'YYYY-MM-DD':
      return /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(Date.parse(value));
    case ISO_FORMATS.dateTime:
      return inIsoDateTimeForm(value);
    case 'iso':
    case 'iso8601':
      return !isNaN(Date.parse(value));
    default:
      return patternReader(format).test(value);
  }
}

function isHttpUrl(value: string): boolean {
  try {
    return /^https?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
}

/**
 * What a rule says against a value, or null when it accepts it. A rule for another kind of
 * value says nothing, nor does one whose parameter is wrong: that is an error of the document.
 * A rule that names a sibling goes through {@link withSibling} first.
 */
export function ruleIssue(rule: DrefRule, value: any): string | null {
  if (paramIssue(rule) !== null) return null;
  const { type, param } = rule;
  const unless = (accepted: boolean, message: string): string | null => (accepted ? null : message);

  if (Array.isArray(value)) {
    switch (type) {
      case 'range':
        if (value.length < param.min) return `List must have at least ${param.min} items, found ${value.length}.`;
        return unless(!(value.length > param.max), `List cannot exceed ${param.max} items, found ${value.length}.`);
      case 'unique':
        return unless(new Set(value.map(canonicalText)).size === value.length, 'All elements in the list must be unique.');
    }
  }

  if (typeof value === 'string') {
    switch (type) {
      case 'minLength':
        return unless(value.length >= param, `Minimum length is ${param}, but got ${value.length}.`);
      case 'maxLength':
        return unless(value.length <= param, `Maximum length is ${param}, but got ${value.length}.`);
      case 'length':
        return unless(value.length === param, `Exact length must be ${param}, but got ${value.length}.`);
      case 'pattern': {
        const pattern = patternOf(rule);
        return unless(typeof pattern === 'string' || pattern.test(value), `Value does not match required regex pattern: ${param}`);
      }
      case 'contains':
        return unless(value.includes(param), `Value must contain '${param}'.`);
      case 'startsWith':
        return unless(value.startsWith(param), `Value must start with '${param}'.`);
      case 'endsWith':
        return unless(value.endsWith(param), `Value must end with '${param}'.`);
      case 'email':
        return unless(EMAIL_REGEX.test(value), 'Value is not a valid email address.');
      case 'url':
        return unless(isHttpUrl(value), 'Value must be a valid HTTP or HTTPS URL.');
      case 'uuid':
        return unless(UUID_REGEX.test(value), 'Value is not a valid UUID format.');
      case 'languageCode':
        return unless(LANG_TAG_REGEX.test(value), "Value is not a well-formed BCP-47 language tag (e.g. 'en', 'pt-BR').");
      case 'lowercase':
        return unless(value === value.toLowerCase(), 'Value must be all lowercase.');
      case 'uppercase':
        return unless(value === value.toUpperCase(), 'Value must be all uppercase.');
      case 'trimmed':
        return unless(value === value.trim(), 'Value must not have leading or trailing whitespace.');
      case 'notEmpty':
        return unless(value.trim() !== '', 'Value cannot be blank or empty.');
      case 'enum':
        return unless(param.includes(value), `Value '${value}' is not in allowed values: [${param.join(', ')}].`);
      case 'dateFormat':
        return unless(inDateFormat(value, param), `Value does not match required date format: ${param}`);
      case 'isoDate':
        return unless(inDateFormat(value, 'YYYY-MM-DD'), 'Value must be a valid ISO-8601 date (YYYY-MM-DD).');
      case 'isoDateTime':
        return unless(
          /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value) && !isNaN(Date.parse(value)),
          'Value must be a valid ISO-8601 date-time timestamp.'
        );
      case 'isoTime':
        return unless(/^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value), 'Value must be a valid ISO-8601 time (HH:mm:ss).');
      case 'after':
        return unless(Date.parse(value) > Date.parse(param), `Value '${value}' must be chronologically after '${param}'.`);
      case 'before':
        return unless(Date.parse(value) < Date.parse(param), `Value '${value}' must be chronologically before '${param}'.`);
    }
  }

  if (typeof value === 'number') {
    switch (type) {
      case 'greaterThan':
        return unless(value > param, `Value must be strictly greater than ${param}.`);
      case 'greaterThanOrEqual':
        return unless(value >= param, `Value must be greater than or equal to ${param}.`);
      case 'lessThan':
        return unless(value < param, `Value must be strictly less than ${param}.`);
      case 'lessThanOrEqual':
        return unless(value <= param, `Value must be less than or equal to ${param}.`);
      case 'positive':
        return unless(value > 0, 'Value must be positive (> 0).');
      case 'negative':
        return unless(value < 0, 'Value must be negative (< 0).');
      case 'positiveInteger':
        return unless(Number.isInteger(value) && value > 0, 'Value must be an integer greater than zero.');
      case 'negativeInteger':
        return unless(Number.isInteger(value) && value < 0, 'Value must be an integer less than zero.');
      case 'multipleOf': {
        // Rounding can leave the remainder just under the step instead of near 0, as for 0.3 and 0.1
        const rest = Math.abs(value % param);
        return unless(!(param > 0) || Math.min(rest, param - rest) <= 0.000001, `Value must be a multiple of ${param}.`);
      }
      case 'precision': {
        const decimals = (plainDigits(value).split('.')[1] ?? '').length;
        return unless(decimals <= param, `Value has ${decimals} decimal places, maximum allowed is ${param}.`);
      }
      case 'epoch':
        return unless(Number.isInteger(value) && value >= 0, 'Value must be a valid whole-number Unix timestamp in seconds.');
      case 'epochMillis':
        return unless(
          Number.isInteger(value) && value >= 0,
          'Value must be a valid whole-number Unix timestamp in milliseconds.'
        );
    }
  }

  if (typeof value === 'boolean') {
    if (type === 'isTrue') return unless(value, 'Field must be true.');
    if (type === 'isFalse') return unless(!value, 'Field must be false.');
  }
  return null;
}
