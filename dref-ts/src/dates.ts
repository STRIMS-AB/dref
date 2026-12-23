import type { Formats } from './types.js';
import { equalValues, hasText, trimBlanks } from './values.js';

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
export function patternReader(pattern: string): RegExp {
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
