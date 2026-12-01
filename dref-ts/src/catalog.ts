/** What a rule is called and what it asks of a value. `{value}` in the description stands for the rule's parameter. */
export interface RuleInfo {
  name: string;
  description: string;
}

/**
 * Every rule a property can carry, with its name and a sentence saying what it asks:
 * regl's rule catalogue (`regl-spec/catalog.json`, the same words), and DRef's own
 * marker `immutable`. Designers and documents use it to say what a rule means where it
 * is chosen. `test/catalog.test.mjs` keeps it equal to regl's file.
 */
export const RULE_CATALOG: Readonly<Record<string, RuleInfo>> = {
  minLength: { name: "Minimum Length", description: "Requires text to be at least {value} characters." },
  maxLength: { name: "Maximum Length", description: "Requires text to be no longer than {value} characters." },
  length: { name: "Exact Length", description: "Requires text to be exactly {value} characters." },
  pattern: { name: "Regex Pattern", description: "Requires text to match the regular expression: {value}." },
  contains: { name: "Contains Text", description: "Requires text to contain the substring: {value}." },
  startsWith: { name: "Starts With", description: "Requires text to start with: {value}." },
  endsWith: { name: "Ends With", description: "Requires text to end with: {value}." },
  email: { name: "Email Address", description: "Requires a valid email address format." },
  url: { name: "URL", description: "Requires a valid HTTP or HTTPS URL." },
  uuid: { name: "UUID", description: "Requires a valid UUID format." },
  languageCode: { name: "Language Code", description: "Requires a well-formed BCP-47 language tag." },
  lowercase: { name: "Lowercase", description: "Requires all characters to be lowercase." },
  uppercase: { name: "Uppercase", description: "Requires all characters to be uppercase." },
  trimmed: { name: "Trimmed", description: "Requires no leading or trailing whitespace." },
  notEmpty: { name: "Not Empty", description: "Requires text to contain at least one non-whitespace character." },
  text: { name: "Human-Readable Text", description: "Marks a field as human-readable text." },
  dateFormat: { name: "Date Format", description: "Requires date/time string to match format pattern: {value}." },
  isoDate: { name: "ISO Date", description: "Requires a valid ISO-8601 calendar date (YYYY-MM-DD)." },
  isoDateTime: { name: "ISO Date-Time", description: "Requires a valid ISO-8601 date-time timestamp." },
  isoTime: { name: "ISO Time", description: "Requires a valid ISO-8601 time (HH:mm:ss)." },
  notNull: { name: "Not Null", description: "Requires the value to be present and not null." },
  enum: { name: "Allowed Values", description: "Restricts the value to a predefined list of allowed strings: {value}." },
  after: { name: "After Date", description: "Requires date/time to be chronologically after {value}." },
  before: { name: "Before Date", description: "Requires date/time to be chronologically before {value}." },
  greaterThan: { name: "Greater Than", description: "Requires the number to be strictly greater than {value}." },
  greaterThanOrEqual: { name: "Greater Than or Equal", description: "Requires the number to be greater than or equal to {value}." },
  lessThan: { name: "Less Than", description: "Requires the number to be strictly less than {value}." },
  lessThanOrEqual: { name: "Less Than or Equal", description: "Requires the number to be less than or equal to {value}." },
  positive: { name: "Positive Number", description: "Requires a number strictly greater than zero." },
  negative: { name: "Negative Number", description: "Requires a number strictly less than zero." },
  positiveInteger: { name: "Positive Integer", description: "Requires a whole number strictly greater than zero." },
  negativeInteger: { name: "Negative Integer", description: "Requires a whole number strictly less than zero." },
  multipleOf: { name: "Multiple Of", description: "Requires the number to be a multiple of {value}." },
  precision: { name: "Decimal Precision", description: "Restricts the maximum number of decimal places to {value}." },
  epoch: { name: "Epoch Seconds", description: "Requires a whole-number Unix timestamp in seconds." },
  epochMillis: { name: "Epoch Milliseconds", description: "Requires a whole-number Unix timestamp in milliseconds." },
  range: { name: "List Size Range", description: "Restricts the number of items in a list to the range {value}." },
  unique: { name: "Unique Items", description: "Requires all items in the list to be distinct." },
  isTrue: { name: "Is True", description: "Requires a boolean value to be true." },
  isFalse: { name: "Is False", description: "Requires a boolean value to be false." },
  // DRef's own: not a rule a value can break on its own, a promise about later writes
  immutable: { name: 'Immutable', description: 'Marks a value that is written once and not changed afterwards.' },
};

/** How a rule's parameter reads inside a sentence: a list as its items, a range as its bounds, another field by its name. */
export function describeParam(param: unknown): string {
  if (param === undefined || param === null || param === '') return '…';
  if (typeof param === 'string' && param.length > 1 && param.startsWith('$')) return `the value of ${param.slice(1)}`;
  if (Array.isArray(param)) return param.map((item) => String(item)).join(', ');
  if (typeof param === 'object') {
    const { min, max } = param as { min?: unknown; max?: unknown };
    if (min !== undefined && max !== undefined) return `${String(min)} to ${String(max)}`;
    if (min !== undefined) return `${String(min)} or more`;
    if (max !== undefined) return `${String(max)} or fewer`;
    return JSON.stringify(param);
  }
  return String(param);
}

/**
 * What a rule asks, as a sentence, with its parameter in place: `describeRule('minLength', 12)`
 * is "Requires text to be at least 12 characters."; without a parameter the place reads "…".
 * Undefined for a rule the catalogue does not have.
 */
export function describeRule(type: string, param?: unknown, catalog: Readonly<Record<string, RuleInfo>> = RULE_CATALOG): string | undefined {
  const info = Object.prototype.hasOwnProperty.call(catalog, type) ? catalog[type] : undefined;
  return info?.description.replace(/\{value\}/g, describeParam(param));
}
