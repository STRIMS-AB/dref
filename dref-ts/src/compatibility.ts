import type {
  CompatibilityChange,
  CompatibilitySeverity,
  DomainDocument,
  DomainModel,
  DrefExtensions,
  DrefProperty,
  DrefRule,
  ExtensionJudge,
  Formats
} from './types.js';
import {
  effectiveAuthority,
  effectiveEphemeral,
  getRules,
  isEmbeddedValue,
  propertyIsImmutable,
  SENSITIVITIES
} from './model.js';
import { formatOf, formatSlot } from './dates.js';
import { resolveModels } from './resolve.js';
import { isFieldRef } from './rules.js';
import { isValidTtl, parseTtlSeconds } from './validator.js';
import { canonicalText, equalValues, hasText, isObject } from './values.js';

/** Adds a change to the list, with the place it is in. */
type Report = (severity: CompatibilitySeverity, code: string, message: string, extension?: string) => void;

/**
 * Compares two versions of a domain and lists what changed, each change with its severity
 * (specification §5.4). What DRef cannot tell is `UNKNOWN`: a change in an extension. A caller
 * who knows an extension judges it with a function, by the key of the extension.
 */
export function diffCompatibility(
  before: DomainDocument,
  after: DomainDocument,
  judges: Record<string, ExtensionJudge> = {}
): CompatibilityChange[] {
  const changes: CompatibilityChange[] = [];
  const reportOn = (place: { model?: string; property?: string }): Report => (severity, code, message, extension) => {
    changes.push({ severity, ...place, ...(extension === undefined ? {} : { extension }), code, message });
  };
  diffExtensions('The domain', before.extensions, after.extensions, judges, reportOn({}));

  const beforeModels = byName(resolveModels(before));
  const afterModels = byName(resolveModels(after));
  for (const [name, bm] of beforeModels) {
    const report = reportOn({ model: name });
    const am = afterModels.get(name);
    if (!am) {
      report('BREAKING', 'modelRemoved', `Model '${name}' was removed.`);
      continue;
    }
    diffModel(bm, am, report);
    diffExtensions(`Model '${name}'`, bm.extensions, am.extensions, judges, report);

    const bProps = byName(bm.properties);
    const aProps = byName(am.properties);
    for (const [property, bp] of bProps) {
      const reportProperty = reportOn({ model: name, property });
      const label = `Property '${name}.${property}'`;
      const ap = aProps.get(property);
      if (!ap) {
        reportProperty('BREAKING', 'propertyRemoved', `${label} was removed.`);
        continue;
      }
      diffProperty(label, bm, am, bp, ap, reportProperty);
      diffFormat(label, bp, ap, before.defaults?.formats, after.defaults?.formats, reportProperty);
      diffExtensions(label, bp.extensions, ap.extensions, judges, reportProperty);
    }
    for (const [property, ap] of aProps) {
      if (bProps.has(property)) continue;
      const reportProperty = reportOn({ model: name, property });
      if (ap.required) reportProperty('BREAKING', 'requiredPropertyAdded', `Required property '${name}.${property}' was added.`);
      else reportProperty('NON_BREAKING', 'propertyAdded', `Optional property '${name}.${property}' was added.`);
    }
  }
  for (const name of afterModels.keys()) {
    if (!beforeModels.has(name)) {
      reportOn({ model: name })('NON_BREAKING', 'modelAdded', `Model '${name}' was added.`);
    }
  }
  return changes;
}

/** Whether what worked with the old version works with the new one: every change is `NON_BREAKING`, and none is unknown. */
export function isDomainCompatible(changes: CompatibilityChange[]): boolean {
  return changes.every((c) => c.severity === 'NON_BREAKING');
}

/** By name; of two with one name, the first. */
function byName<T extends { name: string }>(items: T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) if (!map.has(item.name)) map.set(item.name, item);
  return map;
}

/** A text without the blanks around it; undefined for a blank one, which is none. */
const textOf = (text: string | undefined): string | undefined => (hasText(text) ? text.trim() : undefined);

function diffExtensions(
  label: string,
  before: DrefExtensions | undefined,
  after: DrefExtensions | undefined,
  judges: Record<string, ExtensionJudge>,
  report: Report
): void {
  const old = before ?? {};
  const now = after ?? {};
  for (const key of new Set([...Object.keys(old), ...Object.keys(now)])) {
    const was = Object.hasOwn(old, key) ? old[key] : undefined;
    const is = Object.hasOwn(now, key) ? now[key] : undefined;
    if (was !== undefined && is !== undefined && equalValues(was, is)) continue;
    const verdict = Object.hasOwn(judges, key) ? judges[key](was, is) : undefined;
    const severity = verdict === 'BREAKING' || verdict === 'NON_BREAKING' ? verdict : 'UNKNOWN';
    const what = was === undefined ? 'was added' : is === undefined ? 'was removed' : 'changed';
    report(severity, 'extensionChanged', `${label}: extension '${key}' ${what}.`, key);
  }
}

function diffModel(b: DomainModel, a: DomainModel, report: Report): void {
  const label = `Model '${b.name}'`;
  if ((b.scope ?? '') !== (a.scope ?? '')) {
    report('BREAKING', 'modelScopeChanged', `${label} scope changed from '${b.scope ?? ''}' to '${a.scope ?? ''}'.`);
  }
  const bAuth = b.authority ?? 'internal';
  const aAuth = a.authority ?? 'internal';
  if (bAuth !== aAuth) {
    report('BREAKING', 'modelAuthorityChanged', `${label} authority changed from '${bAuth}' to '${aAuth}'.`);
  }
  // Without a ttl a record is kept for ever
  const keptFor = (ttl: string | undefined): number => (isValidTtl(ttl) ? parseTtlSeconds(ttl) : Infinity);
  if (keptFor(a.ttl) < keptFor(b.ttl)) {
    report('BREAKING', 'ttlShortened', `${label} ttl shortened to ${a.ttl}.`);
  } else if (keptFor(a.ttl) > keptFor(b.ttl)) {
    report('NON_BREAKING', 'ttlLengthened', `${label} ttl lengthened.`);
  }

  const bMin = b.count?.min ?? 0;
  const aMin = a.count?.min ?? 0;
  if (aMin > bMin) report('BREAKING', 'countMinRaised', `${label} count.min raised from ${bMin} to ${aMin}.`);
  else if (aMin < bMin) report('NON_BREAKING', 'countMinLowered', `${label} count.min lowered from ${bMin} to ${aMin}.`);
  const bMax = b.count?.max ?? Infinity;
  const aMax = a.count?.max ?? Infinity;
  if (aMax < bMax) report('BREAKING', 'countMaxLowered', `${label} count.max lowered from ${bMax} to ${aMax}.`);
  else if (aMax > bMax) report('NON_BREAKING', 'countMaxRaised', `${label} count.max raised from ${bMax} to ${aMax}.`);

  if (!!b.deprecated !== !!a.deprecated) {
    report('NON_BREAKING', a.deprecated ? 'modelDeprecated' : 'modelUndeprecated', `${label} deprecated changed.`);
  }
  if (!!b.ephemeral !== !!a.ephemeral) {
    if (a.ephemeral) report('BREAKING', 'modelMadeEphemeral', `${label} became ephemeral.`);
    else report('NON_BREAKING', 'modelMadeDurable', `${label} became durable.`);
  }
  if (textOf(b.display) !== textOf(a.display)) {
    report('NON_BREAKING', 'modelDisplayChanged', `${label} display changed.`);
  }
  if (textOf(b.description) !== textOf(a.description)) {
    report('NON_BREAKING', 'modelDescriptionChanged', `${label} description changed.`);
  }

  const bMaps = new Set((b.mapsFrom ?? []).map((x) => x.name));
  const aMaps = new Set((a.mapsFrom ?? []).map((x) => x.name));
  for (const name of bMaps) {
    if (!aMaps.has(name)) report('BREAKING', 'mappingRemoved', `Mapping '${name}' removed.`);
  }
  for (const name of aMaps) {
    if (!bMaps.has(name)) report('NON_BREAKING', 'mappingAdded', `Mapping '${name}' added.`);
  }
}

function diffProperty(label: string, bm: DomainModel, am: DomainModel, bp: DrefProperty, ap: DrefProperty, report: Report): void {
  // Two value models are of one type here: which one it is has a change of its own
  const typeOf = (p: DrefProperty): string => (isEmbeddedValue(p.type) ? 'value' : p.type);
  if (typeOf(bp) !== typeOf(ap)) {
    report('BREAKING', 'propertyTypeChanged', `${label} type changed.`);
  }
  if (bp.referenceModelName !== ap.referenceModelName) {
    report('BREAKING', 'propertyReferenceChanged', `${label} reference target changed.`);
  }
  if (bp.embeddedModelName !== ap.embeddedModelName) {
    report('BREAKING', 'propertyEmbeddedValueChanged', `${label} value model changed.`);
  }
  if (!!bp.list !== !!ap.list) {
    report('BREAKING', 'propertyListChanged', `${label} list flag changed.`);
  }
  if (!!bp.key !== !!ap.key) {
    report('BREAKING', 'propertyKeyChanged', `${label} key flag changed.`);
  }
  if (!!bp.required !== !!ap.required) {
    if (ap.required) report('BREAKING', 'propertyMadeRequired', `${label} became required.`);
    else report('NON_BREAKING', 'propertyMadeOptional', `${label} became optional.`);
  }
  if (propertyIsImmutable(bp) !== propertyIsImmutable(ap)) {
    if (propertyIsImmutable(ap)) report('BREAKING', 'propertyMadeImmutable', `${label} became immutable.`);
    else report('NON_BREAKING', 'propertyMadeMutable', `${label} became mutable.`);
  }
  if (effectiveAuthority(bp, bm) !== effectiveAuthority(ap, am)) {
    report('BREAKING', 'propertyAuthorityChanged', `${label} authority changed.`);
  }
  const bEph = effectiveEphemeral(bp, bm);
  const aEph = effectiveEphemeral(ap, am);
  if (!bEph && aEph) {
    report('BREAKING', 'propertyMadeEphemeral', `${label} became ephemeral.`);
  } else if (bEph && !aEph) {
    // The records stored so far do not have it
    const missing = ap.required && bm.properties.some((p) => !effectiveEphemeral(p, bm));
    report(missing ? 'BREAKING' : 'NON_BREAKING', 'propertyMadeDurable', `${label} became durable.`);
  }
  const bSens = SENSITIVITIES.indexOf(bp.sensitivity ?? 'internal');
  const aSens = SENSITIVITIES.indexOf(ap.sensitivity ?? 'internal');
  if (aSens > bSens) report('BREAKING', 'sensitivityTightened', `${label} sensitivity raised to '${ap.sensitivity}'.`);
  else if (aSens < bSens) report('NON_BREAKING', 'sensitivityRelaxed', `${label} sensitivity lowered from '${bp.sensitivity}'.`);
  if (!!bp.deprecated !== !!ap.deprecated) {
    report('NON_BREAKING', ap.deprecated ? 'propertyDeprecated' : 'propertyUndeprecated', `${label} deprecated changed.`);
  }
  if (textOf(bp.unit) !== textOf(ap.unit)) {
    report('NON_BREAKING', 'propertyUnitChanged', `${label} unit changed from '${bp.unit ?? ''}' to '${ap.unit ?? ''}'.`);
  }

  const diffRelation = (what: string, code: string, was: string | undefined, is: string | undefined): void => {
    if (was === is) return;
    if (was === undefined) report('NON_BREAKING', `${code}Added`, `${label} ${what} '${is}' was added.`);
    else if (is === undefined) report('BREAKING', `${code}Removed`, `${label} ${what} '${was}' was removed.`);
    else report('BREAKING', `${code}Renamed`, `${label} ${what} was renamed from '${was}' to '${is}'.`);
  };
  diffRelation('relation', 'relation', textOf(bp.relation?.as), textOf(ap.relation?.as));
  diffRelation('inverse relation', 'inverseRelation', textOf(bp.relation?.inverse), textOf(ap.relation?.inverse));

  diffRules(label, getRules(bp), getRules(ap), report);
}

/** The form the values of a date or time are written in: one that stays of its type may be written in another. */
function diffFormat(label: string, bp: DrefProperty, ap: DrefProperty, before: Formats | undefined, after: Formats | undefined, report: Report): void {
  const slot = formatSlot(bp.type);
  if (slot === undefined || bp.type !== ap.type) return;
  const was = formatOf(slot, before);
  const is = formatOf(slot, after);
  if (was !== is) report('BREAKING', 'propertyFormatChanged', `${label} format changed from '${was}' to '${is}'.`);
}

/** A rule as it is compared: what says a default is left out. */
interface ComparedRule {
  type: string;
  param: any;
  warns: boolean;
}

/** The rules by their type. `immutable` is a marker, compared by itself. */
function comparedRules(rules: DrefRule[]): Map<string, ComparedRule[]> {
  const byType = new Map<string, ComparedRule[]>();
  for (const { type, param, severity } of rules) {
    if (type === 'immutable') continue;
    // A range is its bounds, and starts at 0 without a min
    const compared = type === 'range' && isObject(param) ? { min: param.min ?? 0, max: param.max } : (param ?? null);
    byType.set(type, [...(byType.get(type) ?? []), { type, param: compared, warns: severity === 'warn' }]);
  }
  return byType;
}

function diffRules(label: string, before: DrefRule[], after: DrefRule[], report: Report): void {
  const bRules = comparedRules(before);
  const aRules = comparedRules(after);
  const added = (r: ComparedRule) => report(r.warns ? 'NON_BREAKING' : 'BREAKING', 'ruleAdded', `${label}: rule '${r.type}' added.`);
  const removed = (r: ComparedRule) => report('NON_BREAKING', 'ruleRemoved', `${label}: rule '${r.type}' removed.`);

  for (const code of new Set([...bRules.keys(), ...aRules.keys()])) {
    const br = bRules.get(code) ?? [];
    const ar = aRules.get(code) ?? [];
    if (br.length !== 1 || ar.length !== 1) {
      const was = new Set(br.map(canonicalText));
      const is = new Set(ar.map(canonicalText));
      ar.filter((r) => !was.has(canonicalText(r))).forEach(added);
      br.filter((r) => !is.has(canonicalText(r))).forEach(removed);
      continue;
    }
    const [b] = br;
    const [a] = ar;
    if (!b.warns && a.warns) report('NON_BREAKING', 'ruleDemotedToWarn', `${label}: rule '${code}' only warns now.`);
    if (b.warns && !a.warns) report('BREAKING', 'rulePromotedToError', `${label}: rule '${code}' is an error now.`);
    if (equalValues(b.param, a.param)) continue;
    if (a.warns) report('NON_BREAKING', 'ruleChanged', `${label}: warning rule '${code}' changed.`);
    else if (isParamRelaxed(code, b.param, a.param)) report('NON_BREAKING', 'ruleRelaxed', `${label}: rule '${code}' relaxed.`);
    else report('BREAKING', 'ruleTightened', `${label}: rule '${code}' tightened.`);
  }
}

/** Whether a rule with its new parameter `a` accepts all it did with the old one, `b`. */
function isParamRelaxed(code: string, b: any, a: any): boolean {
  if (isFieldRef(b) || isFieldRef(a)) return false;
  switch (code) {
    case 'enum':
      return Array.isArray(b) && Array.isArray(a) && b.every((v) => a.includes(v));
    case 'range':
      return isObject(b) && isObject(a) && a.min <= b.min && (a.max ?? Infinity) >= (b.max ?? Infinity);
    case 'maxLength':
    case 'lessThan':
    case 'lessThanOrEqual':
    case 'before':
      return typeof a === typeof b && a >= b;
    case 'minLength':
    case 'greaterThan':
    case 'greaterThanOrEqual':
    case 'after':
      return typeof a === typeof b && a <= b;
    default:
      return false;
  }
}
