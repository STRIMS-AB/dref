/** An object, as a record or an embedded value is one: not a list, and not a date. */
export function isObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

/**
 * What a record holds under a name. What every object has, such as `constructor`, is not a
 * property of the record: it reads as absent, unless the record has a property of that name.
 */
export function readValue(record: Record<string, any>, name: string): any {
  return name in Object.prototype && !Object.hasOwn(record, name) ? undefined : record[name];
}

/** Writes a property of a record. Any name is one like another, `__proto__` too. */
export function writeValue(record: Record<string, any>, name: string, value: unknown): void {
  Object.defineProperty(record, name, { value, writable: true, enumerable: true, configurable: true });
}

/** In the texts that `canonicalText` puts together: one that stands for itself, and the list or object that it ends. */
class Mark {
  constructor(readonly text: string, readonly ends?: object) {}
}

const COMMA = new Mark(',');

/**
 * A value as one text, the same for two values exactly when they are equal: the order of the
 * keys of an object makes no difference, and a number is its value. Without recursion, so a
 * value may be nested to any depth. Throws for one that holds itself, which has no such text.
 */
export function canonicalText(value: unknown): string {
  let text = '';
  const left: unknown[] = [value]; // what is still to be written, the next one last
  const around = new Set<object>(); // the lists and objects that the next one is in
  while (left.length > 0) {
    const next = left.pop();
    if (next instanceof Mark) {
      text += next.text;
      if (next.ends) around.delete(next.ends);
      continue;
    }
    if (!Array.isArray(next) && !isObject(next)) {
      text += scalarText(next);
      continue;
    }
    if (around.has(next)) throw new TypeError('A value that holds itself cannot be compared.');
    around.add(next);
    if (Array.isArray(next)) {
      text += '[';
      left.push(new Mark(']', next));
      for (let i = next.length - 1; i >= 0; i--) {
        left.push(next[i]);
        if (i > 0) left.push(COMMA);
      }
    } else {
      text += '{';
      left.push(new Mark('}', next));
      const keys = Object.keys(next).filter((key) => next[key] !== undefined).sort();
      for (let i = keys.length - 1; i >= 0; i--) {
        left.push(next[keys[i]], new Mark(`${i > 0 ? ',' : ''}${JSON.stringify(keys[i])}:`));
      }
    }
  }
  return text;
}

/** The canonical text of a value that holds no others. */
function scalarText(value: unknown): string {
  if (value instanceof Date) return `Date(${value.getTime()})`;
  if (typeof value === 'string') return JSON.stringify(value);
  return value === undefined ? 'null' : String(value);
}

/**
 * Whether two JSON values hold the same data (specification §4.8): numbers by their value,
 * lists in order, objects whatever the order of their keys. Inside an object, `null` is not the
 * same as an absent key.
 */
export function equalValues(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'string' && typeof b === 'string') return false;
  return canonicalText(a) === canonicalText(b);
}

/** What kind of value this is, in a word or its class, for a message. */
export function valueKind(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
  if (typeof value !== 'object') return typeof value;
  const name = value.constructor?.name;
  return name && name !== 'Object' ? name : 'object';
}

/** What a document gives where a parameter is asked for, for an error message. */
export function givenParam(param: unknown): string {
  if (param === undefined || param === null) return 'none';
  if (param === '') return 'an empty one';
  return typeof param === 'number' ? String(param) : valueKind(param);
}

/** A number in plain digits, without an exponent: `0.0000001`, not `1e-7`. */
export function plainDigits(value: number): string {
  const text = String(value);
  const parts = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!parts) return text;
  const [, sign, first, rest = '', exponent] = parts;
  const digits = first + rest;
  const whole = Number(exponent) + 1; // how many digits stand before the point
  return sign + (whole > 0 ? digits.padEnd(whole, '0') : `0.${'0'.repeat(-whole)}${digits}`);
}

/** Spaces, tabs, line breaks and no-break spaces. */
const BLANKS = ' \t\r\n\u00a0';

/** A text without the blanks around it. */
export function trimBlanks(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && BLANKS.includes(text[start])) start++;
  while (end > start && BLANKS.includes(text[end - 1])) end--;
  return text.slice(start, end);
}

/**
 * A text without the spaces, line breaks and control characters around it. These are the ones that the
 * rules `trimmed` and `notEmpty` mean in every language; a no-break space is not among them.
 */
export function trimSpaces(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] <= ' ') start++;
  while (end > start && text[end - 1] <= ' ') end--;
  return text.slice(start, end);
}

/** A text without the blanks around it, and with one space for several blanks in a row. */
export function collapseBlanks(text: string): string {
  return trimBlanks(text.replace(/[ \t\r\n\u00a0]+/g, ' '));
}

/** Whether there is a text, and more than blanks in it. */
export function hasText(text: unknown): text is string {
  return typeof text === 'string' && trimBlanks(text) !== '';
}
