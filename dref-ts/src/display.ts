import type { DomainModel } from './types.js';
import { followPath } from './model.js';
import { collapseBlanks, hasText, isObject, plainDigits, readValue, trimBlanks } from './values.js';

/** A name in braces, blanks around it included. */
const PLACE = /\{([^{}]*)\}/g;

/** The names in a display's braces; a display without braces is a name itself. */
function namesOf(display: string): string[] {
  if (!/[{}]/.test(display)) return [trimBlanks(display)];
  return Array.from(display.matchAll(PLACE), ([, name]) => trimBlanks(name));
}

/** Whether every brace of a display has its pair, and a name in it. A blank display is as none. */
export function hasValidDisplaySyntax(display: string | undefined): boolean {
  return !hasText(display) || (!/[{}]/.test(display.replace(PLACE, '')) && namesOf(display).every(Boolean));
}

/** The names a display refers to: `{firstName}, {address.city}` gives `firstName` and `address.city`. */
export function referencedDisplayProperties(display: string | undefined): string[] {
  return hasText(display) ? namesOf(display).filter(Boolean) : [];
}

/** A value as a label shows it; empty for one that shows nothing. */
function shown(value: unknown): string {
  if (typeof value === 'string') return collapseBlanks(value);
  if (typeof value === 'number') return plainDigits(value);
  if (typeof value === 'boolean') return String(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  return Array.isArray(value) ? value.map(shown).filter(Boolean).join(', ') : '';
}

/** What an instance holds under a name, or at a path into its values; undefined when there is nothing. */
function valueAt(instance: Record<string, any>, name: string, model: DomainModel | undefined): unknown {
  const names = model && followPath(model, name)?.names;
  let value: unknown = instance;
  for (const step of names ?? (readValue(instance, name) === undefined ? name.split('.') : [name])) {
    value = isObject(value) ? readValue(value, step) : undefined;
  }
  return value;
}

/**
 * The label of an instance: the model's `display` with the instance's values in it (specification
 * §2.6). Null when there is no `display`, or when none of the properties it names has a value to
 * show. Give the model from `resolveModels`: it tells a path into a value, `address.city`, from
 * a property that has this name.
 */
export function formatDisplay(
  displayOrModel: string | DomainModel | undefined,
  instance: Record<string, any> | undefined
): string | null {
  const model = typeof displayOrModel === 'string' ? undefined : displayOrModel;
  const display = typeof displayOrModel === 'string' ? displayOrModel : model?.display;
  if (!hasText(display) || !isObject(instance)) return null;
  const template = /[{}]/.test(display) ? display : `{${display}}`;
  let any = false;
  const label = template.replace(PLACE, (_, name: string) => {
    const text = shown(valueAt(instance, trimBlanks(name), model));
    if (text) any = true;
    return text;
  });
  return any ? collapseBlanks(label) : null;
}
