import type {
  DomainModel,
  FieldMapping,
  Formats,
  MappingDefinition,
  MappingField,
  MappingResult,
  Transform,
  TransformType,
  ValidationResult,
} from './types.js';
import { formatOf, formatSlot, ISO_FORMATS, isEpochFormat, readDate, writeDate } from './dates.js';
import { followPath, type PropertyPath } from './model.js';
import { mappingShapeErrors, mappingUnknownAttributes } from './shape.js';
import { givenParam, hasText, isObject, plainDigits, readValue, trimBlanks, writeValue } from './values.js';

type CustomResolver = (reference: string) => ((value: any) => any) | undefined;

/** Domain context for a mapping: which domain the mapper is importing into. */
export interface MapOptions {
  custom?: CustomResolver;
  /**
   * Target DRef model, one of `resolveModels`. It gives the `formatDate` output format, and
   * it is what makes `address.city` a place inside the value `address`. Without it, a target is
   * the name of a property, whatever is in it.
   */
  targetModel?: DomainModel;
  /** The domain document's `defaults.formats` (dref token patterns per field type). */
  formats?: Formats;
}

/**
 * Maps a foreign payload onto the target instance. The mapper performs no
 * validation of the incoming object — validating it against its own model
 * document is the caller's responsibility. For each configured field it reads
 * the source property, runs the transform chain left to right, and writes the
 * result to the target property, or inside a value the target model holds
 * (`address.city`). `options` describes the domain being imported
 * into, so `formatDate` can emit the target model's format. The payload is never changed.
 */
export function mapInstance(
  source: Record<string, any>,
  mapping: MappingDefinition,
  options?: MapOptions | CustomResolver
): MappingResult {
  const opts: MapOptions = typeof options === 'function' ? { custom: options } : (options || {});
  if (!isObject(source)) {
    return {
      isValid: false,
      errors: [{
        field: mapping.name,
        rule: 'required',
        message: 'Foreign payload must be a non-null map. Validate it against its source model document first.',
      }],
    };
  }

  const instance: Record<string, any> = {};
  for (const entry of mapping.fields || []) {
    const target = mappingTarget(entry);
    if (!hasText(target)) continue; // several sources and no target: an error of the mapping
    const field = typeof entry === 'string' ? { from: entry } : entry;
    const { names, property } = targetPath(target, opts.targetModel);
    const outputFormat = formatOf(formatSlot(property?.type ?? '') ?? 'dateTime', opts.formats);
    write(instance, names, applyChain(readSource(field, source), toTransforms(field), opts.custom, outputFormat));
  }
  return { isValid: true, errors: [], instance };
}

/**
 * The target a mapping field writes to: `to`, or `from` for a 1:1 copy. Undefined for a field
 * that reads several sources and does not say where they go.
 */
export function mappingTarget(field: MappingField): string | undefined {
  if (typeof field === 'string') return field;
  if (hasText(field.to)) return field.to;
  return typeof field.from === 'string' ? field.from : undefined;
}

function targetPath(target: string, model: DomainModel | undefined): PropertyPath {
  return (model && followPath(model, target)) ?? { names: [target] };
}

/**
 * Writes a result where the names lead. Inside a value nothing is written for a source that is
 * not there, so a payload without an address gives no address. A value on the way is copied
 * before it is written into: it may come from the payload.
 */
function write(instance: Record<string, any>, names: string[], result: any): void {
  const holders = names.slice(0, -1);
  if (holders.length > 0 && (result === null || result === undefined)) return;
  let inside = instance;
  for (const name of holders) {
    const held = readValue(inside, name);
    const copy = isObject(held) ? { ...held } : {};
    writeValue(inside, name, copy);
    inside = copy;
  }
  writeValue(inside, names[names.length - 1], result);
}

/**
 * Reads a mapping field's source value: a single `from` property directly, or —
 * for an array `from` — the array of the source properties' present values in
 * declared order (absent/null sources are skipped; when none is present the
 * value is null, so the transform chain passes it through untouched). `from` is
 * the whole name of a field of the payload, never a path.
 */
function readSource(field: FieldMapping, source: Record<string, any>): any {
  if (!Array.isArray(field.from)) {
    return readValue(source, field.from);
  }
  const present = field.from.map((f) => readValue(source, f)).filter((v) => v !== undefined && v !== null);
  return present.length > 0 ? present : null;
}

function toTransforms(field: FieldMapping): Transform[] {
  return (field.transform || []).map((step) =>
    typeof step === 'string' ? { type: step as TransformType } : step
  );
}

/**
 * Runs a transform chain left to right. Null passes through untouched except
 * through `default`, `constant` and `custom`. `dateFormat` is the format a
 * `formatDate` step writes: a dref token pattern, `iso8601`, `epoch` or
 * `epochMillis` (default: the ISO form of a `DateTime`).
 */
export function applyChain(
  value: any,
  transforms: Transform[],
  custom?: CustomResolver,
  dateFormat?: string
): any {
  let current = value;
  for (const transform of transforms) {
    if (
      current === null ||
      current === undefined
    ) {
      if (transform.type !== 'default' && transform.type !== 'constant' && transform.type !== 'custom') {
        continue;
      }
    }
    current = applyTransform(current, transform, custom, dateFormat);
  }
  return current;
}

/** A decimal number written as text, such as `12`, `-3.5` or `1e3`; null for any other text. */
function readDecimal(text: string): number | null {
  const trimmed = trimBlanks(text);
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(trimmed)) return null;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : null;
}

/** A number or a boolean as text; a number is in plain digits, as in a label. */
const written = (value: number | boolean): string => (typeof value === 'number' ? plainDigits(value) : String(value));

/**
 * Applies a single transform to a value. One that cannot be applied leaves the
 * value as it came: `upperCase` on a number, `toNumber` on `"12 kg"`, or `multiply`
 * when the result is too large for a number. `dateFormat` is the format a
 * `formatDate` step writes, as in {@link applyChain}.
 */
export function applyTransform(
  value: any,
  transform: Transform,
  custom?: CustomResolver,
  dateFormat?: string
): any {
  const { type, param } = transform;
  const computed = (result: number): number => (Number.isFinite(result) ? result : value);
  switch (type) {
    // STRING
    case 'lowerCase':
      return typeof value === 'string' ? value.toLowerCase() : value;
    case 'upperCase':
      return typeof value === 'string' ? value.toUpperCase() : value;
    case 'trim':
      return typeof value === 'string' ? trimBlanks(value) : value;
    case 'prefix':
      return typeof value === 'string' ? String(param) + value : value;
    case 'suffix':
      return typeof value === 'string' ? value + String(param) : value;
    case 'stripPrefix':
      return typeof value === 'string' && value.startsWith(String(param))
        ? value.slice(String(param).length)
        : value;
    case 'stripSuffix':
      return typeof value === 'string' && value.endsWith(String(param))
        ? value.slice(0, value.length - String(param).length)
        : value;
    case 'replace': {
      const pattern = String(param?.pattern ?? '');
      const replacement = String(param?.replacement ?? '');
      return typeof value === 'string' && pattern ? value.split(pattern).join(replacement) : value;
    }
    case 'substring': {
      if (typeof value !== 'string') return value;
      const start = Math.max(Number(param?.start ?? 0), 0);
      const end = Math.max(Number(param?.end ?? value.length), 0);
      return value.slice(start, end);
    }
    // STRING (array-level)
    case 'join': {
      if (!Array.isArray(value)) return value;
      const separator = param === null || param === undefined ? '' : String(param);
      const present = value.filter((v) => v !== null && v !== undefined);
      if (present.some((v) => typeof v === 'object')) return value;
      return present.map((v) => (typeof v === 'string' ? v : written(v))).join(separator);
    }
    // NUMBER
    case 'multiply':
      return typeof value === 'number' ? computed(value * Number(param ?? 1)) : value;
    case 'divide':
      return typeof value === 'number' ? computed(value / Number(param ?? 1)) : value;
    case 'abs':
      return typeof value === 'number' ? Math.abs(value) : value;
    case 'round':
      return typeof value === 'number' ? Math.round(value) : value;
    case 'roundTo': {
      if (typeof value !== 'number') return value;
      const factor = Math.pow(10, Number(param ?? 0));
      return computed(Math.round(value * factor) / factor);
    }
    // COERCION
    case 'toNumber': {
      if (typeof value === 'string') return readDecimal(value) ?? value;
      if (typeof value === 'boolean') return value ? 1 : 0;
      return value;
    }
    case 'toString':
      return typeof value === 'number' || typeof value === 'boolean' ? written(value) : value;
    case 'toBoolean': {
      if (typeof value === 'boolean') return value;
      if (typeof value === 'number') return value !== 0;
      if (typeof value === 'string') {
        const t = trimBlanks(value).toLowerCase();
        if (['true', '1', 'yes'].includes(t)) return true;
        if (['false', '0', 'no'].includes(t)) return false;
      }
      return value;
    }
    // TEMPORAL
    case 'formatDate':
      return formatDate(value, param, formatOf('dateTime', { dateTime: dateFormat }));
    // COMMON
    case 'default':
      return value === null || value === undefined || (typeof value === 'string' && !hasText(value)) ? param : value;
    case 'constant':
      return param;
    // CUSTOM
    case 'custom': {
      if (!custom) {
        throw new Error(`Custom transform '${String(param)}' requires a custom resolver to be supplied to mapInstance.`);
      }
      const fn = custom(String(param));
      if (!fn) {
        throw new Error(`No custom transform registered for: ${String(param)}`);
      }
      return fn(value);
    }
    default:
      return value;
  }
}

/** The first and the last second that four digits of a year can say: 0000-01-01 and 9999-12-31. */
const FIRST_SECOND = -62167219200;
const LAST_SECOND = 253402300799;

function formatDate(value: any, param: any, output: string): any {
  const seconds = instantOf(value, trimBlanks(String(param ?? '')));
  if (seconds === null) return value;
  if (!isEpochFormat(output) && (seconds < FIRST_SECOND || seconds > LAST_SECOND)) return value;
  return writeDate(seconds, output);
}

/** The instant a value names in its source format, in whole seconds since the Unix epoch; null when it names none. */
function instantOf(value: any, source: string): number | null {
  const unix = source.toLowerCase() === 'unix';
  if (typeof value === 'string' && !unix && source !== '') return readDate(value, source);
  const epoch = typeof value === 'string' ? readDecimal(value) : typeof value === 'number' ? value : null;
  // A number so large is in milliseconds
  if (epoch !== null) return Math.floor(Math.abs(epoch) > 10_000_000_000 ? epoch / 1000 : epoch);
  return typeof value === 'string' && !unix ? readDate(value, ISO_FORMATS.dateTime) : null;
}

/** The parameter a transform takes: in words, and whether a given one is it. */
interface TransformParam {
  what: string;
  fits(param: any): boolean;
}

const isPosition = (position: unknown): boolean => position === undefined || (Number.isInteger(position) && Number(position) >= 0);

const TEXT: TransformParam = { what: 'a text', fits: (param) => typeof param === 'string' };
const NUMBER: TransformParam = { what: 'a number', fits: (param) => Number.isFinite(param) };
const ANYTHING: TransformParam = { what: 'a value', fits: () => true };

/** Every transform of the transformation catalogue with its parameter; null for one that takes none. */
const TRANSFORMS: Readonly<Record<TransformType, TransformParam | null>> = {
  lowerCase: null,
  upperCase: null,
  trim: null,
  prefix: TEXT,
  suffix: TEXT,
  stripPrefix: TEXT,
  stripSuffix: TEXT,
  replace: {
    what: 'an object { pattern, replacement? } of texts whose pattern is not empty',
    fits: (param) => TEXT.fits(param.pattern) && param.pattern !== '' && (param.replacement === undefined || TEXT.fits(param.replacement)),
  },
  substring: {
    what: 'an object { start?, end? } of whole numbers from 0 up',
    fits: (param) => isObject(param) && isPosition(param.start) && isPosition(param.end),
  },
  join: TEXT,
  multiply: NUMBER,
  divide: NUMBER,
  abs: null,
  round: null,
  roundTo: { what: 'a whole number', fits: (param) => Number.isInteger(param) },
  toNumber: null,
  toString: null,
  toBoolean: null,
  formatDate: TEXT,
  default: ANYTHING,
  constant: ANYTHING,
  custom: TEXT,
};

/**
 * Why a transform cannot run, or null when it can: `unknownTransform` (the catalogue does not
 * have it) or `param` (it is missing, of another type, or given to a transform that takes none).
 */
export function transformIssue(transform: string | Transform): { rule: string; message: string } | null {
  const { type, param = null } = typeof transform === 'string' ? { type: transform } : transform;
  if (!Object.hasOwn(TRANSFORMS, type)) {
    return { rule: 'unknownTransform', message: `Unknown transform '${type}': the transformation catalog has no such transform.` };
  }
  const takes = TRANSFORMS[type as TransformType];
  if (takes === null) {
    return param === null ? null : { rule: 'param', message: `Transform '${type}' does not accept a parameter.` };
  }
  return param !== null && takes.fits(param)
    ? null
    : { rule: 'param', message: `Transform '${type}' requires ${takes.what} as its parameter, got ${givenParam(param)}.` };
}

/**
 * Validates one mapping by itself: that it has a name, and that each field says what it reads
 * and, when it reads several sources, where they go. A source is read once: a second time is a
 * `duplicateFrom`. Its targets and transforms are checked by `validateModel`, with the model.
 */
export function validateMappingDefinition(mapping: MappingDefinition): ValidationResult {
  const errors = mappingShapeErrors(mapping);
  const warnings = mappingUnknownAttributes(mapping);
  if (errors.length > 0) return { isValid: false, errors, warnings };
  if (!hasText(mapping.name)) {
    errors.push({ field: 'name', rule: 'required', message: 'Mapping definition requires a name.' });
  }
  const read = new Set<string>();
  for (const entry of mapping.fields || []) {
    const from = typeof entry === 'string' ? entry : entry.from;
    const sources: unknown[] = Array.isArray(from) ? from : [from];
    if (sources.length === 0 || !sources.every(hasText)) {
      errors.push({ field: 'from', rule: 'required', message: 'Every mapping field needs a `from` source property.' });
    }
    for (const source of sources.filter(hasText)) {
      if (read.has(source)) {
        errors.push({ field: source, rule: 'duplicateFrom', message: `Duplicate source field in mapping: ${source}` });
      }
      read.add(source);
    }
    if (Array.isArray(from) && !hasText(mappingTarget(entry))) {
      errors.push({ field: 'to', rule: 'required', message: 'A multi-field mapping requires a `to` target property.' });
    }
  }
  return { isValid: errors.length === 0, errors, warnings };
}
