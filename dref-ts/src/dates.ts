import type { Formats } from './types.js';
import { equalValues, hasText, trimBlanks, trimSpaces } from './values.js';

/** The ISO form of each kind of date and time: what its values are written in unless the domain says otherwise. */
export const ISO_FORMATS: Readonly<Required<Formats>> = {
  date: 'YYYY-MM-DD',
  time: 'HH:mm:ss',
  dateTime: 'YYYY-MM-DDTHH:mm:ssZ'
};

/** Every token of a pattern with its number of digits. Any other character stands for itself. */
const TOKEN_DIGITS: Readonly<Record<string, number>> = { YYYY: 4, MM: 2, DD: 2, HH: 2, mm: 2, ss: 2 };

/** A pattern in pieces: what stands for itself at the even places, the tokens at the odd ones. */
const piecesOf = (pattern: string): string[] => pattern.split(/(YYYY|MM|DD|HH|mm|ss)/);

/** The slot of `defaults.formats` a type follows; undefined for a type that is no date or time. */
export function formatSlot(type: string): keyof Formats | undefined {
  switch (type) {
    case 'Date':
      return 'date';
    case 'Time':
      return 'time';
    case 'DateTime':
      return 'dateTime';
    default:
      return undefined;
  }
}

/** The format the values of a slot are written in: a pattern of tokens, `epoch` or `epochMillis`. */
export function formatOf(slot: keyof Formats, formats?: Formats): string {
  const declared = formats?.[slot];
  return !hasText(declared) || declared === 'iso8601' ? ISO_FORMATS[slot] : declared;
}

/** Whether a date or time in this format is a number of seconds or milliseconds, not a text. */
export function isEpochFormat(format: string): boolean {
  return format === 'epoch' || format === 'epochMillis';
}

/** Whether the values of a type are numbers of seconds or milliseconds under the domain's formats. */
export function isEpochType(type: string, formats?: Formats): boolean {
  const slot = formatSlot(type);
  return slot !== undefined && isEpochFormat(formatOf(slot, formats));
}

/** A regular expression for the texts written in a pattern, with a group for the digits of each token. */
function patternReader(pattern: string): RegExp {
  const source = piecesOf(pattern).map((piece, i) =>
    i % 2 === 1 ? `(\\d{${TOKEN_DIGITS[piece]}})` : piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  );
  return new RegExp(`^${source.join('')}$`);
}

/** The parts of a date and time, by their tokens. */
export type DateParts = Record<'YYYY' | 'MM' | 'DD' | 'HH' | 'mm' | 'ss', number>;

/** The first there is of each part. */
const FIRST: DateParts = { YYYY: 1970, MM: 1, DD: 1, HH: 0, mm: 0, ss: 0 };

/**
 * The instant a text names, in seconds since the Unix epoch. A part the pattern does not have
 * is the first there is, unless `missing` says otherwise: `MM/YYYY` gives the 1st of the month.
 * Null for a text that is not in the pattern, blanks around it aside, or that names a day or a
 * time that does not exist.
 */
export function readDate(text: string, pattern: string, missing: DateParts = FIRST): number | null {
  const tokens = piecesOf(pattern).filter((_, i) => i % 2 === 1);
  // No instant can be read from a pattern that has a token twice
  if (new Set(tokens).size < tokens.length) return null;
  // The ISO form of a DateTime may carry a fraction of a second; an instant is to the second
  const given = pattern === ISO_FORMATS.dateTime ? trimBlanks(text).replace(/\.\d{1,9}Z$/, 'Z') : trimBlanks(text);
  const match = patternReader(pattern).exec(given);
  if (!match) return null;

  const named = { ...missing, ...Object.fromEntries(tokens.map((token, i) => [token, Number(match[i + 1])])) };
  const date = new Date(0);
  date.setUTCFullYear(named.YYYY, named.MM - 1, named.DD);
  date.setUTCHours(named.HH, named.mm, named.ss);
  // JavaScript makes the 3rd of March of the 31st of February: that day does not exist
  return equalValues(partsOfDate(date), named) ? date.getTime() / 1000 : null;
}

// What the rules for texts say of a date or time (specification §4.1), each as regl's engine for Java does ---------

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,9})?)?$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}(:?\d{2})?)?$/;

/** A day, and maybe a time and an offset from UTC. */
const INSTANT =
  /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{0,9}))?)?(Z|[+-]\d{2}(?:(?::\d{2}){1,2}|(?:\d{2}){1,2})?)?)?$/i;

/** The most characters in a `dateFormat`: regl reads no longer one. */
const MAX_FORMAT_LENGTH = 100;

/** Below this a number in a text is a number of seconds, and from here on of milliseconds. */
const FIRST_MILLIS = 100_000_000_000;

/** Whether a text is a day that exists, as `2026-01-31`. */
export function isIsoDate(text: string): boolean {
  return ISO_DATE.test(text) && readInstant(text) !== null;
}

/** Whether a text is a time of day, as `09:30`, `09:30:00` or `09:30:00.250`. */
export function isIsoTime(text: string): boolean {
  return ISO_TIME.test(text);
}

/** Whether a text is a day that exists and a time, as `2026-01-31T09:30:00Z`; seconds and offset may be left out. */
export function isIsoDateTime(text: string): boolean {
  return ISO_DATETIME.test(text) && readInstant(text) !== null;
}

/**
 * The instant that `after` and `before` compare, in milliseconds since the Unix epoch: an ISO date or
 * date-time, in UTC unless it has an offset, or a whole number of seconds or milliseconds. Null for
 * any other text, and for a day or a time that does not exist.
 */
export function readInstant(text: string): number | null {
  const given = trimSpaces(text);
  if (/^[+-]?\d+$/.test(given)) {
    const number = Number(given);
    if (Math.abs(number) >= 2 ** 63) return null;
    return number < FIRST_MILLIS ? number * 1000 : number;
  }
  const match = INSTANT.exec(given);
  if (!match) return null;
  const [, day, hh = '0', mm = '0', ss, fraction = '', offset] = match;
  const start = readDate(day, ISO_FORMATS.date);
  if (start === null) return null;

  const [hour, minute] = [Number(hh), Number(mm)];
  let second = Number(ss ?? 0);
  // With its seconds and an offset, a time may be the end of the day or a leap second, which counts as the one before
  const exact = ss !== undefined && offset !== undefined;
  const endOfDay = exact && hour === 24 && minute === 0 && second === 0 && !/[1-9]/.test(fraction);
  if (exact && hour === 23 && minute === 59 && second === 60) second = 59;
  if ((hour > 23 && !endOfDay) || minute > 59 || second > 59) return null;

  // +0130 stands after seconds only, as Java has it; +01 and +01:30 after minutes too
  if (ss === undefined && /\d{4}$/.test(offset ?? '')) return null;
  const [offsetHour = 0, offsetMinute = 0, offsetSecond = 0] = (offset?.match(/\d{2}/g) ?? []).map(Number);
  const ahead = offsetHour * 3600 + offsetMinute * 60 + offsetSecond;
  if (offsetMinute > 59 || offsetSecond > 59 || ahead > 18 * 3600) return null;

  const seconds = start + hour * 3600 + minute * 60 + second + (offset?.startsWith('-') ? ahead : -ahead);
  return seconds * 1000 + Number(fraction.padEnd(3, '0').slice(0, 3));
}

/**
 * Whether a text is written in the format of a `dateFormat` rule: a pattern of tokens, or `iso8601` for
 * any ISO date or time. Its numbers are within their ranges, and 24:00:00 is the end of a day. Whether
 * the month has such a day is not asked: that is what `isoDate` and the type `Date` are for.
 */
export function matchesFormat(text: string, format: string): boolean {
  if (/^iso(8601)?$/i.test(format)) return isIsoDate(text) || isIsoDateTime(text) || isIsoTime(text);
  if (!hasText(format) || format.length > MAX_FORMAT_LENGTH) return false;
  // The ISO form of a DateTime may carry a fraction of a second
  const fraction = format === ISO_FORMATS.dateTime ? /\.(\d{1,9})Z$/.exec(text) : null;
  const match = patternReader(format).exec(fraction ? `${text.slice(0, fraction.index)}Z` : text);
  if (!match) return false;

  const named: Partial<DateParts> = {};
  for (const [i, token] of piecesOf(format).filter((_, i) => i % 2 === 1).entries()) {
    const part = token as keyof DateParts;
    const number = Number(match[i + 1]);
    if ((named[part] ?? number) !== number) return false; // a token that stands twice says one thing
    named[part] = number;
  }
  const { YYYY, MM, DD, HH = 0, mm = 0, ss = 0 } = named;
  // Only a whole date is judged: 31/02 may be a day of some year
  if (YYYY !== undefined && MM !== undefined && DD !== undefined && (MM < 1 || MM > 12 || DD < 1 || DD > 31)) return false;
  if (mm > 59 || ss > 59) return false;
  return HH < 24 || (HH === 24 && mm === 0 && ss === 0 && !/[1-9]/.test(fraction?.[1] ?? ''));
}

function partsOfDate(date: Date): DateParts {
  return {
    YYYY: date.getUTCFullYear(),
    MM: date.getUTCMonth() + 1,
    DD: date.getUTCDate(),
    HH: date.getUTCHours(),
    mm: date.getUTCMinutes(),
    ss: date.getUTCSeconds()
  };
}

/** An instant in a format: a number for `epoch` (seconds) and `epochMillis`, otherwise a text. */
export function writeDate(seconds: number, format: string): number | string {
  if (format === 'epoch') return seconds;
  if (format === 'epochMillis') return seconds * 1000;
  const parts: Record<string, number> = partsOfDate(new Date(seconds * 1000));
  return piecesOf(format)
    .map((piece, i) => (i % 2 === 1 ? String(parts[piece]).padStart(TOKEN_DIGITS[piece], '0') : piece))
    .join('');
}

/** A JavaScript `Date` as the values of a type are written: what a rule reads. */
export function writeDateObject(date: Date, type: string, formats?: Formats): number | string {
  const format = formatOf(formatSlot(type) ?? 'dateTime', formats);
  if (format === 'epochMillis') return date.getTime();
  // The ISO form of a DateTime keeps the milliseconds
  if (format === ISO_FORMATS.dateTime) return date.toISOString();
  return writeDate(Math.floor(date.getTime() / 1000), format);
}
