import type { DomainDocument, DomainModel, DrefProperty, DrefRule, Formats } from './types.js';
import { formatOf, formatSlot, isEpochFormat, readDate, readInstant, writeDate, type DateParts } from './dates.js';
import { say, wordedError } from './messages.js';
import { getRules } from './model.js';
import { resolveModels } from './resolve.js';
import { isFieldRef, isListRule, withSibling } from './rules.js';
import { writeValue } from './values.js';

/** The most values an example holds: lists of values that hold lists multiply, and a few lines can ask for millions. */
const MAX_VALUES = 10_000;

/**
 * An example record of a model: one value per property, following its type, its
 * field type's rules and its own, and the domain's formats. A `#Model` reference
 * holds an example of that model's key, and an `@ValueModel` property an example of
 * that value. The same domain gives the same example every time.
 *
 * It is a starting point, not a proof: most rule sets are followed (bounds, lengths,
 * prefixes, enums, common patterns), but a pattern the sampler cannot read, or rules
 * that contradict each other, leave a value that {@link validateInstance} reports.
 * Check the example with {@link validateInstance} before relying on it.
 *
 * Throws when the domain has no such model, or a property names a field type the
 * domain does not declare (as {@link resolveModels} does), and when no example can be
 * made: a value that holds itself has no end, and one of more than 10,000 values is
 * no use to a reader.
 */
export function exampleInstance(domain: DomainDocument, modelName: string): Record<string, any> {
  const model = resolveModels(domain).find((m) => m.name === modelName);
  if (!model) throw wordedError(say('noExample.model', { model: modelName }));
  return new ExampleMaker(domain.defaults?.formats).record(model, 0);
}

/** Makes the records and values of one example. */
class ExampleMaker {
  /** How many values it holds so far. */
  private values = 0;
  /** The models of the record that is made and of the values around it. */
  private readonly open = new Set<DomainModel>();

  constructor(private readonly formats: Formats | undefined) {}

  record(model: DomainModel, variant: number): Record<string, any> {
    if (this.open.has(model)) throw wordedError(say('noExample.cycle', { model: model.name }));
    this.open.add(model);
    const properties = model.properties ?? [];
    const made: Record<string, any> = {};
    // Properties whose rules name a sibling (`$field`) come after the ones they name
    const waits = (p: DrefProperty) => getRules(p).some((r) => isFieldRef(r.param));
    for (const prop of [...properties.filter((p) => !waits(p)), ...properties.filter(waits)]) {
      const rules = getRules(prop).flatMap((rule) => withSibling(rule, properties, made) ?? []);
      writeValue(made, prop.name, this.value(prop, rules, variant));
    }
    this.open.delete(model);

    // In the model's own order, whatever order the values were made in
    const ordered: Record<string, any> = {};
    for (const { name } of properties) writeValue(ordered, name, made[name]);
    return ordered;
  }

  private value(prop: DrefProperty, rules: DrefRule[], variant: number): any {
    if (!prop.list) return this.single(prop, rules, variant);
    const range = rules.find((r) => r.type === 'range')?.param as { min?: number; max?: number } | undefined;
    let count = Math.max(1, Number(range?.min ?? 1) || 1);
    if (range?.max !== undefined && Number.isFinite(Number(range.max))) count = Math.min(count, Math.max(0, Number(range.max)));
    count = Math.min(count, 20);
    const itemRules = rules.filter((r) => !isListRule(r.type));
    const items: any[] = [];
    for (let i = 0; i < count; i++) items.push(this.single(prop, itemRules, variant + i));
    return items;
  }

  private single(prop: DrefProperty, rules: DrefRule[], n: number): any {
    if (++this.values > MAX_VALUES) throw wordedError(say('noExample.size'));
    return prop.embeddedModel ? this.record(prop.embeddedModel, n) : scalar(prop, rules, this.formats, n);
  }
}

/** The `n`th example of a single value: 0 is the plain one, the others differ from it (items of a list). */
function scalar(prop: DrefProperty, rules: DrefRule[], formats: Formats | undefined, n: number): any {
  const allowed = rules.find((r) => r.type === 'enum' && Array.isArray(r.param) && r.param.length > 0)?.param as any[] | undefined;
  switch (prop.type) {
    case 'Number':
    case 'Integer':
      return allowed ? allowed[n % allowed.length] : number(prop.type === 'Integer', rules, n);
    case 'Boolean':
      if (rules.some((r) => r.type === 'isTrue')) return true;
      if (rules.some((r) => r.type === 'isFalse')) return false;
      return n % 2 === 0;
    case 'Date':
    case 'Time':
    case 'DateTime':
      return temporal(prop.type, rules, formats, n);
    default:
      return allowed ? allowed[n % allowed.length] : text(prop.name, rules, n);
  }
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

function number(integer: boolean, rules: DrefRule[], n: number): number {
  let lo = -Infinity, hi = Infinity, loOpen = false, hiOpen = false;
  let multiple: number | undefined, decimals: number | undefined;
  const above = (v: number, open: boolean) => { if (v > lo || (v === lo && open)) { lo = v; loOpen = open; } };
  const below = (v: number, open: boolean) => { if (v < hi || (v === hi && open)) { hi = v; hiOpen = open; } };
  for (const rule of rules) {
    const p = Number(rule.param);
    switch (rule.type) {
      case 'positive': above(0, true); break;
      case 'negative': below(0, true); break;
      case 'positiveInteger': above(0, true); integer = true; break;
      case 'negativeInteger': below(0, true); integer = true; break;
      case 'greaterThan': if (Number.isFinite(p)) above(p, true); break;
      case 'greaterThanOrEqual': if (Number.isFinite(p)) above(p, false); break;
      case 'lessThan': if (Number.isFinite(p)) below(p, true); break;
      case 'lessThanOrEqual': if (Number.isFinite(p)) below(p, false); break;
      case 'multipleOf': if (Number.isFinite(p) && p > 0) multiple = p; break;
      case 'precision': if (Number.isInteger(p) && p >= 0) decimals = p; break;
      default: break;
    }
  }
  const whole = integer || decimals === 0;
  const step = multiple ?? 1;
  const inside = (v: number) => (v > lo || (v === lo && !loOpen)) && (v < hi || (v === hi && !hiOpen));

  let value: number;
  if (Number.isFinite(lo) && Number.isFinite(hi)) value = (lo + hi) / 2;
  else if (Number.isFinite(lo)) value = lo + step;
  else if (Number.isFinite(hi)) value = hi - step;
  else value = whole || multiple !== undefined ? step : 12.5;

  if (multiple !== undefined) {
    value = Math.round(value / multiple) * multiple;
    for (let i = 0; i < 1000 && !(value > lo || (value === lo && !loOpen)); i++) value += multiple;
    for (let i = 0; i < 1000 && !(value < hi || (value === hi && !hiOpen)); i++) value -= multiple;
  } else if (whole) {
    value = Math.floor(value);
    if (!inside(value)) value = Math.floor(lo) + 1;
    if (!inside(value)) value = Math.ceil(hi) - 1;
  }
  if (decimals !== undefined) value = Number(value.toFixed(decimals));
  else if (!whole) value = Number(value.toFixed(6));

  // Another item of a list: the next step up, when the bounds leave room for it
  const next = value + n * step;
  return n > 0 && inside(next) ? Number(next.toFixed(decimals ?? 6)) : value;
}

// ---------------------------------------------------------------------------
// Dates and times
// ---------------------------------------------------------------------------

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Every example is built around one instant, so that it is the same from run to run. In seconds since the Unix epoch. */
const SAMPLE = Date.UTC(2026, 0, 15, 9, 30, 0) / 1000;
/** What a bound does not say, such as the day of a time, is that of the sample. */
const SAMPLE_DAY: DateParts = { YYYY: 2026, MM: 1, DD: 15, HH: 0, mm: 0, ss: 0 };

function temporal(type: 'Date' | 'Time' | 'DateTime', rules: DrefRule[], formats: Formats | undefined, n: number): string | number {
  const format = formatOf(formatSlot(type)!, formats);
  // A time goes past its bound by a minute: a day later it would be the same time again
  const past = type === 'Time' ? MINUTE : DAY;
  let at = SAMPLE;
  for (const rule of rules) {
    if (rule.type !== 'after' && rule.type !== 'before') continue;
    const bound = instant(rule.param, format);
    if (bound !== null) at = rule.type === 'after' ? Math.max(at, bound + past) : Math.min(at, bound - past);
  }
  return writeDate(at + n * (type === 'Time' ? HOUR : DAY), format);
}

/** The instant a bound names, written as the property's own values are (or in ISO 8601); null when it does not read. */
function instant(bound: unknown, format: string): number | null {
  if (typeof bound === 'number') return format === 'epoch' ? bound : bound / 1000;
  if (typeof bound !== 'string') return null;
  const read = isEpochFormat(format) ? null : readDate(bound, format, SAMPLE_DAY);
  const iso = readInstant(bound);
  return read ?? (iso === null ? null : iso / 1000);
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

/** What a property is called says what a free text holds, when no rule says more. */
const NAMED: [RegExp, string][] = [
  [/^(e?mail)$/, 'ana@example.com'],
  [/^(url|link|website|homepage)$/, 'https://example.com'],
  [/^(phone|telephone|mobile)$/, '+46701234567'],
  [/^(city|town)$/, 'Stockholm'],
  [/^country$/, 'SE'],
  [/^currency$/, 'EUR'],
  [/^(language|locale)$/, 'en'],
];

function text(name: string, rules: DrefRule[], n: number): string {
  const has = (type: string) => rules.some((r) => r.type === type);
  const param = (type: string) => rules.find((r) => r.type === type)?.param;
  const suffix = n > 0 ? String(n + 1) : '';

  // A value with a form of its own is left as it is made
  if (has('email')) return `ana${suffix}@example.com`;
  if (has('url')) return `https://example.com/item${suffix}`;
  if (has('uuid')) return `3f2b8c1e-5d47-4a6b-9c0e-7f1a2b3c4d${(0x5e + n).toString(16).padStart(2, '0').slice(-2)}`;
  if (has('languageCode')) return ['en', 'de', 'fr', 'sv', 'es', 'it'][n % 6];
  const pattern = param('pattern');
  if (typeof pattern === 'string') {
    const sampled = fromPattern(pattern, n);
    if (sampled !== null) return sampled;
  }

  const lastWord = (name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z]+/).filter(Boolean).pop() ?? '').toLowerCase();
  let core = NAMED.find(([word]) => word.test(lastWord))?.[1] ?? 'example';

  const contains = param('contains');
  if (typeof contains === 'string' && !core.includes(contains)) core += contains;
  const starts = param('startsWith'), ends = param('endsWith');
  const prefix = typeof starts === 'string' && !core.startsWith(starts) ? starts : '';
  const tail = typeof ends === 'string' && !core.endsWith(ends) ? ends : '';

  const exact = Number(param('length')), min = Number(param('minLength')), max = Number(param('maxLength'));
  const atLeast = Number.isFinite(exact) ? exact : Number.isFinite(min) ? min : 0;
  const atMost = Number.isFinite(exact) ? exact : Number.isFinite(max) ? max : Infinity;
  // What tells one item of a list from the next stays when a length cuts the text
  const room = (limit: number) => Math.max(0, limit - prefix.length - tail.length - suffix.length);
  if (core.length > room(atMost)) core = core.slice(0, room(atMost));
  while (core.length < room(atLeast)) core += 'x';

  let value = prefix + core + suffix + tail;
  if (has('lowercase')) value = value.toLowerCase();
  if (has('uppercase')) value = value.toUpperCase();
  if (has('trimmed')) value = value.trim();
  return value;
}

// ---------------------------------------------------------------------------
// A value for a regular expression
// ---------------------------------------------------------------------------

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const DIGITS = '1234567890';
const WORD = LETTERS + LETTERS.toUpperCase() + '0123456789_';

/**
 * A text the pattern accepts, or null when it uses something this sampler does not
 * read (lookarounds, back-references, named groups, Unicode classes) or the text it
 * made does not match after all. Reads literals, escapes, `.`, character classes,
 * groups with alternatives and quantifiers.
 */
function fromPattern(source: string, n: number): string | null {
  try {
    let at = 0;
    let turn = n; // rotates the picks, so repeated classes do not repeat one character
    const pick = (set: string) => set[turn++ % set.length];
    const peek = () => source[at];
    const fail = (): never => { throw new Error('unsupported'); };

    const repeat = (): number => {
      let count = 1;
      const c = peek();
      if (c === '?') { at++; count = 1; }
      else if (c === '*') { at++; count = 2; }
      else if (c === '+') { at++; count = 3; }
      else if (c === '{') {
        const m = /^\{(\d+)(,(\d*))?\}/.exec(source.slice(at));
        if (!m) return 1; // a literal brace
        at += m[0].length;
        const least = Number(m[1]);
        count = m[2] === undefined ? least : m[3] === '' ? Math.max(least, 3) : Math.min(Number(m[3]), Math.max(least, 6));
      } else return 1;
      if (peek() === '?' || peek() === '+') at++; // lazy or possessive: the same texts
      return count;
    };

    const escaped = (inClass: boolean): string => {
      const c = source[at++];
      switch (c) {
        case 'd': return DIGITS;
        case 'w': return WORD;
        case 's': return ' ';
        case 't': return '\t';
        case 'n': return '\n';
        case 'b': return inClass ? fail() : '';
        case 'D': case 'W': case 'S': case 'B': case 'p': case 'P': case 'k': case 'u': case 'x': case 'c': return fail();
        default: return /[0-9]/.test(c) ? fail() : c;
      }
    };

    const charClass = (): string => {
      const negated = peek() === '^';
      if (negated) at++;
      let set = '';
      while (at < source.length && peek() !== ']') {
        let from = source[at++];
        if (from === '\\') {
          const set1 = escaped(true);
          if (set1.length !== 1) { set += set1; continue; }
          from = set1;
        }
        if (peek() === '-' && source[at + 1] !== ']' && source[at + 1] !== undefined) {
          at++;
          let to = source[at++];
          if (to === '\\') to = escaped(true);
          if (to.length !== 1 || to.charCodeAt(0) < from.charCodeAt(0) || to.charCodeAt(0) - from.charCodeAt(0) > 512) fail();
          for (let code = from.charCodeAt(0); code <= to.charCodeAt(0); code++) set += String.fromCharCode(code);
        } else set += from;
      }
      if (peek() !== ']') fail();
      at++;
      if (!negated) return set || fail();
      const others = [...(LETTERS + DIGITS + LETTERS.toUpperCase() + '_- ')].filter((ch) => !set.includes(ch)).join('');
      return others || fail();
    };

    const sequence = (): string => {
      let out = '';
      while (at < source.length && peek() !== '|' && peek() !== ')') {
        const c = source[at++];
        if (c === '^' || c === '$') continue;
        let piece: () => string;
        if (c === '(') {
          if (peek() === '?') {
            if (source[at + 1] !== ':') fail();
            at += 2;
          }
          const start = at;
          const first = alternatives();
          if (peek() !== ')') fail();
          at++;
          const count = repeat();
          const after = at;
          if (count > 0) out += first;
          // A repeated group is made again each time, from its place in the pattern
          for (let i = 1; i < count; i++) {
            at = start;
            out += alternatives();
          }
          at = after;
          if (out.length > 200) fail();
          continue;
        }
        if (c === '[') { const set = charClass(); piece = () => pick(set); }
        else if (c === '.') piece = () => pick(LETTERS);
        else if (c === '\\') { const set = escaped(false); piece = () => (set.length > 1 ? pick(set) : set); }
        else if (c === '*' || c === '+' || c === '?') return fail();
        else piece = () => c;
        const count = repeat();
        for (let i = 0; i < count; i++) out += piece();
        if (out.length > 200) fail();
      }
      return out;
    };

    function alternatives(): string {
      const first = sequence();
      // The first alternative is the example; the others are read past
      while (peek() === '|') { at++; sequence(); }
      return first;
    }

    const value = alternatives();
    if (at < source.length) return null;
    return new RegExp(source).test(value) ? value : null;
  } catch {
    return null;
  }
}
