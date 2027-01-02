import { catalogRule, type RuleTarget } from './catalog.js';
import { formatSlot, isEpochType, isIsoDate, isIsoDateTime, isIsoTime, matchesFormat, readInstant } from './dates.js';
import { isEmbeddedValue } from './model.js';
import { givenOf, say, type MessageCode } from './messages.js';
import type { DrefProperty, DrefRule, Formats, MessageValue, Wording } from './types.js';
import { isHttpUrl } from './url.js';
import { canonicalText, isObject, plainDigits, readValue, trimSpaces } from './values.js';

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
export function paramIssue({ type, param }: DrefRule): Wording | null {
  const rule = catalogRule(type);
  if (!rule) return null;
  const got = givenOf(param);
  switch (rule.parameterType) {
    case undefined:
      return param === undefined || param === null ? null : say('param.none', { rule: type });
    case 'STRING':
      return typeof param === 'string' && param !== ''
        ? null
        : say('param.text', { rule: type, got });
    case 'NUMBER':
      if (isFieldRef(param)) return null;
      if (COUNTING_RULES.has(type)) {
        return Number.isInteger(param) ? null : say('param.integer', { rule: type, got });
      }
      return Number.isFinite(param) ? null : say('param.number', { rule: type, got });
    case 'LIST':
      return Array.isArray(param) && param.length > 0 && param.every((v) => typeof v === 'string')
        ? null
        : say('param.list', { rule: type, got });
    case 'OBJECT': {
      if (!isObject(param)) return say('param.range', { rule: type, got });
      for (const bound of ['min', 'max']) {
        if (bound in param && !(Number.isInteger(param[bound]) && param[bound] >= 0)) {
          return say('param.bound', { rule: type, bound });
        }
      }
      return param.min > param.max ? say('param.minAboveMax', { rule: type, min: param.min, max: param.max }) : null;
    }
  }
}

/** The regular expression of a `pattern`, or what is wrong with it. */
function readPattern(pattern: string): RegExp | Wording {
  if (pattern.length > MAX_PATTERN_LENGTH) return say('rulePattern.length', { max: MAX_PATTERN_LENGTH });
  try {
    return new RegExp(pattern);
  } catch (e) {
    return say('rulePattern.syntax', { reason: e instanceof Error ? e.message : String(e) });
  }
}

/** What each `pattern` rule was read as, so that a rule is read once and not for each value. */
const readPatterns = new WeakMap<DrefRule, { param: string; pattern: RegExp | Wording }>();

function patternOf(rule: DrefRule): RegExp | Wording {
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
): { rule: string; wording: Wording } | null {
  const code = String(rule.type);
  if (code === 'immutable') return null;
  const target = catalogRule(code)?.targetType;
  if (!target) {
    return { rule: 'unknownRule', wording: say('unknownRule', { rule: code }) };
  }
  if (isEmbeddedValue(property.type)) {
    return code === 'notNull' || (target === 'LIST' && property.list)
      ? null
      : {
          rule: 'ruleType',
          wording: say('ruleType.embeddedValue', { name: property.name, type: property.type, rule: code })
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
    return { rule: 'ruleType', wording: say('ruleType.target', { type: String(declared), rule: code, target }) };
  }
  if (code === 'pattern' && paramIssue(rule) === null && !isFieldRef(rule.param)) {
    const pattern = patternOf(rule);
    if (!(pattern instanceof RegExp)) return { rule: 'rulePattern', wording: pattern };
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
): { rule: string; wording: Wording } | null {
  const name = String(rule.param).slice(1);
  if (name === '') {
    return { rule: 'fieldRef', wording: say('fieldRef.property', { rule: rule.type, name: property.name }) };
  }
  if (name === property.name) {
    return {
      rule: 'selfFieldRef',
      wording: say('selfFieldRef', { rule: rule.type, name: property.name })
    };
  }
  const sibling = properties.find((p) => p?.name === name);
  if (!sibling) {
    return {
      rule: 'unknownFieldRef',
      wording: say('unknownFieldRef', { rule: rule.type, name: property.name, sibling: name })
    };
  }
  const takes = catalogRule(rule.type)?.parameterType;
  if (takes !== 'NUMBER' && takes !== 'STRING') return null;
  const expected = takes === 'NUMBER' ? 'Number' : 'String';
  const known = isEmbeddedValue(sibling.type) || valueTarget(sibling.type) !== undefined;
  if (!sibling.list && (!known || sibling.type === expected)) return null;
  const values = { rule: rule.type, expected, sibling: name };
  return {
    rule: 'fieldRefType',
    wording: sibling.list ? say('fieldRefType.list', values) : say('fieldRefType.type', { ...values, type: sibling.type })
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
      : typeof param === 'string' && param !== '' && (rule.type !== 'pattern' || readPattern(param) instanceof RegExp);
  return fits ? { ...rule, param } : null;
}

// A rule against a value -----------------------------------------------------------------------

/** The last instant regl takes as a Unix timestamp, in seconds: the start of the year 3000. */
const LAST_EPOCH = 32503680000;

const isTimestamp = (value: number, last: number): boolean => Number.isInteger(value) && value >= 0 && value <= last;

/** How two dates or times follow each other: below 0, 0 or above 0. NaN, which is none of them, when one does not read. */
const compareInstants = (a: string, b: string): number => (readInstant(a) ?? NaN) - (readInstant(b) ?? NaN);

/**
 * What a rule says against a value, or null when it accepts it. A rule for another kind of
 * value says nothing, nor does one whose parameter is wrong: that is an error of the document.
 * A rule that names a sibling goes through {@link withSibling} first.
 */
export function ruleIssue(rule: DrefRule, value: any): Wording | null {
  if (paramIssue(rule) !== null) return null;
  const { type, param } = rule;
  const unless = (accepted: boolean, code: MessageCode, values?: Record<string, MessageValue>): Wording | null =>
    accepted ? null : say(code, values);

  if (Array.isArray(value)) {
    switch (type) {
      case 'range':
        if (value.length < param.min) return say('range.min', { min: param.min, count: value.length });
        return unless(!(value.length > param.max), 'range.max', { max: param.max, count: value.length });
      case 'unique':
        return unless(new Set(value.map(canonicalText)).size === value.length, type);
    }
  }

  if (typeof value === 'string') {
    switch (type) {
      case 'minLength':
        return unless(value.length >= param, type, { param, length: value.length });
      case 'maxLength':
        return unless(value.length <= param, type, { param, length: value.length });
      case 'length':
        return unless(value.length === param, type, { param, length: value.length });
      case 'pattern': {
        const pattern = patternOf(rule);
        return unless(!(pattern instanceof RegExp) || pattern.test(value), 'pattern.value', { param });
      }
      case 'contains':
        return unless(value.includes(param), type, { param });
      case 'startsWith':
        return unless(value.startsWith(param), type, { param });
      case 'endsWith':
        return unless(value.endsWith(param), type, { param });
      case 'email':
        return unless(EMAIL_REGEX.test(value), type);
      case 'url':
        return unless(isHttpUrl(value), type);
      case 'uuid':
        return unless(UUID_REGEX.test(value), type);
      case 'languageCode':
        return unless(LANG_TAG_REGEX.test(value), type);
      case 'lowercase':
        return unless(value === value.toLowerCase(), type);
      case 'uppercase':
        return unless(value === value.toUpperCase(), type);
      case 'trimmed':
        return unless(value === trimSpaces(value), type);
      case 'notEmpty':
        return unless(trimSpaces(value) !== '', type);
      case 'enum':
        return unless(param.includes(value), type, { value, allowed: param });
      case 'dateFormat':
        return unless(matchesFormat(value, param), type, { param });
      case 'isoDate':
        return unless(isIsoDate(value), type);
      case 'isoDateTime':
        return unless(isIsoDateTime(value), type);
      case 'isoTime':
        return unless(isIsoTime(value), type);
      case 'after':
        return unless(compareInstants(value, param) > 0, type, { value, param });
      case 'before':
        return unless(compareInstants(value, param) < 0, type, { value, param });
    }
  }

  if (typeof value === 'number') {
    switch (type) {
      case 'greaterThan':
        return unless(value > param, type, { param });
      case 'greaterThanOrEqual':
        return unless(value >= param, 'greaterThanOrEqual.value', { param });
      case 'lessThan':
        return unless(value < param, type, { param });
      case 'lessThanOrEqual':
        return unless(value <= param, type, { param });
      case 'positive':
        return unless(value > 0, type);
      case 'negative':
        return unless(value < 0, type);
      case 'positiveInteger':
        return unless(Number.isInteger(value) && value > 0, type);
      case 'negativeInteger':
        return unless(Number.isInteger(value) && value < 0, type);
      case 'multipleOf': {
        // Rounding can leave the remainder just under the step instead of near 0, as for 0.3 and 0.1
        const rest = Math.abs(value % param);
        return unless(!(param > 0) || Math.min(rest, param - rest) <= 0.000001, type, { param });
      }
      case 'precision': {
        const decimals = (plainDigits(value).split('.')[1] ?? '').length;
        return unless(decimals <= param, type, { decimals, param });
      }
      case 'epoch':
        return unless(isTimestamp(value, LAST_EPOCH), type);
      case 'epochMillis':
        return unless(isTimestamp(value, LAST_EPOCH * 1000), type);
    }
  }

  if (typeof value === 'boolean') {
    if (type === 'isTrue') return unless(value, type);
    if (type === 'isFalse') return unless(!value, type);
  }
  return null;
}
