import type {
  CompatibilityChange,
  DomainDocument,
  DomainModel,
  DrefProperty,
  DrefRule,
  Sensitivity
} from './types.js';
import { isValidTtl, parseTtlSeconds, propertyIsImmutable, resolveModels } from './validator.js';

const SENSITIVITY_LEVEL: Record<Sensitivity, number> = {
  public: 0,
  internal: 1,
  personal: 2,
  secret: 3
};

export function diffCompatibility(before: DomainDocument, after: DomainDocument): CompatibilityChange[] {
  const changes: CompatibilityChange[] = [];
  const beforeModels = new Map<string, DomainModel>();
  for (const m of resolveModels(before)) beforeModels.set(m.name, m);
  const afterModels = new Map<string, DomainModel>();
  for (const m of resolveModels(after)) afterModels.set(m.name, m);

  for (const bm of beforeModels.values()) {
    const am = afterModels.get(bm.name);
    if (!am) {
      changes.push({ severity: 'BREAKING', model: bm.name, code: 'modelRemoved', message: `Model '${bm.name}' was removed.` });
      continue;
    }
    diffModel(bm, am, changes);
  }
  for (const am of afterModels.values()) {
    if (!beforeModels.has(am.name)) {
      changes.push({ severity: 'NON_BREAKING', model: am.name, code: 'modelAdded', message: `Model '${am.name}' was added.` });
    }
  }
  return changes;
}

export function isDomainCompatible(changes: CompatibilityChange[]): boolean {
  return !changes.some((c) => c.severity === 'BREAKING');
}

function diffModel(b: DomainModel, a: DomainModel, out: CompatibilityChange[]): void {
  const m = b.name;
  if ((b.scope ?? null) !== (a.scope ?? null)) {
    out.push({ severity: 'BREAKING', model: m, code: 'modelScopeChanged', message: `Model '${m}' scope changed from '${b.scope ?? ''}' to '${a.scope ?? ''}'.` });
  }
  const bAuth = b.authority ?? 'internal';
  const aAuth = a.authority ?? 'internal';
  if (bAuth !== aAuth) {
    out.push({ severity: 'BREAKING', model: m, code: 'modelAuthorityChanged', message: `Model '${m}' authority changed from '${bAuth}' to '${aAuth}'.` });
  }
  const bTtl = b.ttl && isValidTtl(b.ttl) ? parseTtlSeconds(b.ttl) : null;
  const aTtl = a.ttl && isValidTtl(a.ttl) ? parseTtlSeconds(a.ttl) : null;
  if (bTtl !== aTtl) {
    if (aTtl !== null && (bTtl === null || aTtl < bTtl)) {
      out.push({ severity: 'BREAKING', model: m, code: 'ttlShortened', message: `Model '${m}' ttl shortened to ${a.ttl}.` });
    } else {
      out.push({ severity: 'NON_BREAKING', model: m, code: 'ttlLengthened', message: `Model '${m}' ttl lengthened.` });
    }
  }
  const bMin = b.count?.min ?? null;
  const aMin = a.count?.min ?? null;
  if (bMin !== aMin) {
    out.push({
      severity: aMin !== null && (bMin === null || aMin > bMin) ? 'BREAKING' : 'NON_BREAKING',
      model: m,
      code: aMin !== null && (bMin === null || aMin > bMin) ? 'countMinRaised' : 'countMinLowered',
      message: `Model '${m}' count.min changed from ${bMin} to ${aMin}.`
    });
  }
  const bMax = b.count?.max ?? null;
  const aMax = a.count?.max ?? null;
  if (bMax !== aMax) {
    out.push({
      severity: aMax !== null && (bMax === null || aMax < bMax) ? 'BREAKING' : 'NON_BREAKING',
      model: m,
      code: aMax !== null && (bMax === null || aMax < bMax) ? 'countMaxLowered' : 'countMaxRaised',
      message: `Model '${m}' count.max changed from ${bMax} to ${aMax}.`
    });
  }
  if (!!b.deprecated !== !!a.deprecated) {
    out.push({ severity: 'NON_BREAKING', model: m, code: a.deprecated ? 'modelDeprecated' : 'modelUndeprecated', message: `Model '${m}' deprecated changed.` });
  }
  if ((b.display?.trim() || null) !== (a.display?.trim() || null)) {
    out.push({ severity: 'NON_BREAKING', model: m, code: 'modelDisplayChanged', message: `Model '${m}' display changed.` });
  }

  const bMaps = new Set((b.mapsFrom ?? []).map((x) => x.name));
  const aMaps = new Set((a.mapsFrom ?? []).map((x) => x.name));
  for (const name of bMaps) {
    if (!aMaps.has(name)) out.push({ severity: 'BREAKING', model: m, code: 'mappingRemoved', message: `Mapping '${name}' removed.` });
  }
  for (const name of aMaps) {
    if (!bMaps.has(name)) out.push({ severity: 'NON_BREAKING', model: m, code: 'mappingAdded', message: `Mapping '${name}' added.` });
  }

  const bProps = new Map((b.properties ?? []).map((p) => [p.name, p]));
  const aProps = new Map((a.properties ?? []).map((p) => [p.name, p]));
  for (const bp of bProps.values()) {
    const ap = aProps.get(bp.name);
    if (!ap) {
      out.push({ severity: 'BREAKING', model: m, property: bp.name, code: 'propertyRemoved', message: `Property '${m}.${bp.name}' was removed.` });
      continue;
    }
    diffProperty(b, a, bp, ap, out);
  }
  for (const ap of aProps.values()) {
    if (!bProps.has(ap.name)) {
      out.push({
        severity: ap.required ? 'BREAKING' : 'NON_BREAKING',
        model: m,
        property: ap.name,
        code: ap.required ? 'requiredPropertyAdded' : 'propertyAdded',
        message: `${ap.required ? 'Required' : 'Optional'} property '${m}.${ap.name}' was added.`
      });
    }
  }
}

function diffProperty(bm: DomainModel, am: DomainModel, bp: DrefProperty, ap: DrefProperty, out: CompatibilityChange[]): void {
  const m = bm.name;
  const p = bp.name;
  if (bp.type !== ap.type) {
    out.push({ severity: 'BREAKING', model: m, property: p, code: 'propertyTypeChanged', message: `Property '${m}.${p}' type changed.` });
  }
  if ((bp.referenceModelName ?? null) !== (ap.referenceModelName ?? null)) {
    out.push({ severity: 'BREAKING', model: m, property: p, code: 'propertyReferenceChanged', message: `Property '${m}.${p}' reference target changed.` });
  }
  if (!!bp.list !== !!ap.list) {
    out.push({ severity: 'BREAKING', model: m, property: p, code: 'propertyListChanged', message: `Property '${m}.${p}' list flag changed.` });
  }
  if (!!bp.key !== !!ap.key) {
    out.push({ severity: 'BREAKING', model: m, property: p, code: 'propertyKeyChanged', message: `Property '${m}.${p}' key flag changed.` });
  }
  if (!!bp.required !== !!ap.required) {
    out.push({ severity: ap.required ? 'BREAKING' : 'NON_BREAKING', model: m, property: p, code: ap.required ? 'propertyMadeRequired' : 'propertyMadeOptional', message: `Property '${m}.${p}' required changed.` });
  }
  if (propertyIsImmutable(bp) !== propertyIsImmutable(ap)) {
    out.push({ severity: propertyIsImmutable(ap) ? 'BREAKING' : 'NON_BREAKING', model: m, property: p, code: propertyIsImmutable(ap) ? 'propertyMadeImmutable' : 'propertyMadeMutable', message: `Property '${m}.${p}' immutability changed.` });
  }
  const bAuth = bp.authority ?? bm.authority ?? 'internal';
  const aAuth = ap.authority ?? am.authority ?? 'internal';
  if (bAuth !== aAuth) {
    out.push({ severity: 'BREAKING', model: m, property: p, code: 'propertyAuthorityChanged', message: `Property '${m}.${p}' authority changed.` });
  }
  const bSens = bp.sensitivity ?? 'internal';
  const aSens = ap.sensitivity ?? 'internal';
  if (bSens !== aSens) {
    const stricter = SENSITIVITY_LEVEL[aSens] > SENSITIVITY_LEVEL[bSens];
    out.push({ severity: stricter ? 'BREAKING' : 'NON_BREAKING', model: m, property: p, code: stricter ? 'sensitivityTightened' : 'sensitivityRelaxed', message: `Property '${m}.${p}' sensitivity changed.` });
  }
  if (!!bp.deprecated !== !!ap.deprecated) {
    out.push({ severity: 'NON_BREAKING', model: m, property: p, code: ap.deprecated ? 'propertyDeprecated' : 'propertyUndeprecated', message: `Property '${m}.${p}' deprecated changed.` });
  }
  const bAs = bp.relation?.as?.trim() || null;
  const aAs = ap.relation?.as?.trim() || null;
  if (bAs !== aAs) {
    out.push({ severity: bAs ? 'BREAKING' : 'NON_BREAKING', model: m, property: p, code: bAs ? (aAs ? 'relationRenamed' : 'relationRemoved') : 'relationAdded', message: `Property '${m}.${p}' relation changed.` });
  }
  const bInv = bp.relation?.inverse?.trim() || null;
  const aInv = ap.relation?.inverse?.trim() || null;
  if (bInv !== aInv) {
    out.push({ severity: bInv ? 'BREAKING' : 'NON_BREAKING', model: m, property: p, code: bInv ? (aInv ? 'inverseRelationRenamed' : 'inverseRelationRemoved') : 'inverseRelationAdded', message: `Property '${m}.${p}' inverse relation changed.` });
  }
  diffRules(m, p, bp.rules ?? [], ap.rules ?? [], out);
}

function diffRules(m: string, p: string, before: DrefRule[], after: DrefRule[], out: CompatibilityChange[]): void {
  const bMap = new Map<string, DrefRule[]>();
  for (const r of before) {
    if (r.type === 'immutable') continue;
    bMap.set(r.type, [...(bMap.get(r.type) ?? []), r]);
  }
  const aMap = new Map<string, DrefRule[]>();
  for (const r of after) {
    if (r.type === 'immutable') continue;
    aMap.set(r.type, [...(aMap.get(r.type) ?? []), r]);
  }
  for (const code of new Set([...bMap.keys(), ...aMap.keys()])) {
    const br = bMap.get(code) ?? [];
    const ar = aMap.get(code) ?? [];
    if (br.length === 1 && ar.length === 1) {
      const b = br[0];
      const a = ar[0];
      const bw = b.severity === 'warn';
      const aw = a.severity === 'warn';
      if (bw !== aw) {
        out.push({ severity: aw ? 'NON_BREAKING' : 'BREAKING', model: m, property: p, code: aw ? 'ruleDemotedToWarn' : 'rulePromotedToError', message: `Rule '${code}' severity changed.` });
      }
      if (JSON.stringify(b.param) !== JSON.stringify(a.param)) {
        if (aw) {
          out.push({ severity: 'NON_BREAKING', model: m, property: p, code: 'ruleChanged', message: `Warning rule '${code}' changed.` });
        } else {
          const relaxed = isParamRelaxed(code, b.param, a.param);
          out.push({ severity: relaxed ? 'NON_BREAKING' : 'BREAKING', model: m, property: p, code: relaxed ? 'ruleRelaxed' : 'ruleTightened', message: `Rule '${code}' ${relaxed ? 'relaxed' : 'tightened'}.` });
        }
      }
      continue;
    }
    for (const r of ar) {
      if (!br.some((x) => x.severity === r.severity && JSON.stringify(x.param) === JSON.stringify(r.param))) {
        out.push({ severity: r.severity === 'warn' ? 'NON_BREAKING' : 'BREAKING', model: m, property: p, code: 'ruleAdded', message: `Rule '${code}' added.` });
      }
    }
    for (const r of br) {
      if (!ar.some((x) => x.severity === r.severity && JSON.stringify(x.param) === JSON.stringify(r.param))) {
        out.push({ severity: 'NON_BREAKING', model: m, property: p, code: 'ruleRemoved', message: `Rule '${code}' removed.` });
      }
    }
  }
}

function isParamRelaxed(code: string, b: any, a: any): boolean {
  if (code === 'enum' && Array.isArray(b) && Array.isArray(a)) {
    const as = new Set(a.map(String));
    return b.every((v) => as.has(String(v)));
  }
  if (typeof b === 'number' && typeof a === 'number') {
    if (code === 'maxLength' || code === 'lessThan' || code === 'lessThanOrEqual') return a >= b;
    if (code === 'minLength' || code === 'greaterThan' || code === 'greaterThanOrEqual') return a <= b;
  }
  if (code === 'range' && b && a && typeof b === 'object' && typeof a === 'object') {
    const minOk = a.min === undefined || (b.min !== undefined && a.min <= b.min);
    const maxOk = a.max === undefined || (b.max !== undefined && a.max >= b.max);
    return minOk && maxOk;
  }
  if (typeof b === 'string' && typeof a === 'string') {
    if (code === 'before') return a >= b;
    if (code === 'after') return a <= b;
  }
  return false;
}
