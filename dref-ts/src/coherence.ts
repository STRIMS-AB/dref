import type { DomainDocument, DrefFieldType, DrefRule, MessageValue, Wording } from './types.js';
import type { DomainDraft } from './composer.js';
import { setFieldType, updateProperty } from './composer.js';
import { messageText, say } from './messages.js';
import { BUILTIN_FIELD_TYPES, embeddedValueName, getRules, isEmbeddedValue, isModelReference, modelReferenceName } from './model.js';
import { resolveFieldTypes, resolveModels } from './resolve.js';
import { canonicalText } from './values.js';

/** A property of a model, by name. */
export interface PropertyRef {
  model: string;
  property: string;
}

/** One definition for properties that should share it. */
export interface FieldTypeSuggestion {
  /** The type the properties would take: a field type (declared already, or free to make) or a `#Model` reference. */
  name: string;
  /** The field type to make; absent when `name` exists already. */
  definition?: DrefFieldType;
  /** The properties that would take it. */
  members: PropertyRef[];
}

/**
 * A place where the models of a domain disagree, or say the same thing twice. Not an
 * error: every model is valid on its own. A hint is what a reader of the whole domain
 * would notice.
 *
 * - `sameNameType`: a property of this name has another type in another model.
 * - `sameNameRules`: a property of this name and type is checked in another model and
 *   has no rules here.
 * - `repeatedRules`: the same rules are written on several properties.
 * - `namedFieldType`: the domain has a field type of the property's own name, which the
 *   property does not use: it is still plain, or writes out the same rules by hand.
 */
export interface CoherenceHint {
  model: string;
  property: string;
  rule: 'sameNameType' | 'sameNameRules' | 'repeatedRules' | 'namedFieldType';
  /** In English. */
  message: string;
  /** What the message says, for `messageText` to say it in another language. */
  wording: Wording;
  /** The properties it is compared with. */
  others: PropertyRef[];
  /** What would make them one definition, when the types agree. */
  fieldType?: FieldTypeSuggestion;
}

interface Seen extends PropertyRef {
  key: boolean;
  /** The type as written: `String`, a field type, `#Model`. */
  declared: string;
  /** The builtin type and list flag it comes down to. */
  type: string;
  list: boolean;
  /** Every rule its values follow: its field type's or its referenced key's, then its own. */
  rules: DrefRule[];
  /** The rules written on the property itself. */
  own: DrefRule[];
}

/** `immutable` is a marker, not a rule a value follows. */
const checks = (rules: DrefRule[]): DrefRule[] => rules.filter((r) => r && r.type !== 'immutable');

/** A rule set as one text: the same rules in any order give the same text. */
function canonical(rules: DrefRule[]): string {
  return rules.map((r) => canonicalText([r.type, r.param, r.severity === 'warn' ? 'warn' : 'error'])).sort().join();
}

const article = (word: string): string => (/^[aeiou]/i.test(word) ? 'an' : 'a');
const quoted = (ref: PropertyRef): string => `${ref.model}.${ref.property}`;

/** The first items, and how many more there are. */
function listed(items: string[], most = 3): MessageValue {
  const shown = items.slice(0, most);
  return items.length > most ? say('listed.more', { items: shown, n: items.length - most }) : shown;
}

const hintOf = (x: PropertyRef, rule: CoherenceHint['rule'], wording: Wording): Pick<CoherenceHint, 'model' | 'property' | 'rule' | 'message' | 'wording'> =>
  ({ model: x.model, property: x.property, rule, message: messageText(wording), wording });

/**
 * Where the domain's models disagree: the same property name with another type, a
 * property checked in one model and not in another of the same name, the same rules
 * repeated on several properties. Two models' keys are never compared with each
 * other: each names its own records its own way.
 *
 * Empty when the domain cannot be resolved (an undeclared field type): its errors
 * come first.
 */
export function coherenceHints(domain: DomainDocument): CoherenceHint[] {
  let resolved;
  try {
    resolved = resolveModels(domain);
  } catch {
    return [];
  }
  const declaredTypes = domain.defaults?.fields ?? {};
  const seen: Seen[] = [];
  (domain.models ?? []).forEach((model, m) => {
    (model.properties ?? []).forEach((prop, p) => {
      const res = resolved[m]?.properties?.[p];
      if (!model?.name || !prop?.name || !res) return;
      seen.push({
        model: model.name, property: prop.name, key: !!prop.key, declared: String(prop.type),
        type: String(res.type), list: !!res.list, rules: checks(getRules(res)), own: checks(getRules(prop)),
      });
    });
  });

  const shape = (s: Seen) => `${s.type}${s.list ? ' list' : ''}`;
  const plain = (s: Seen): Wording => say(s.list ? 'typed.list' : 'typed.plain', { a: article(s.type), type: s.type });
  const describe = (s: Seen): Wording => {
    if (isModelReference(s.declared)) return say('typed.reference', { model: modelReferenceName(s.declared) });
    if (isEmbeddedValue(s.declared)) return say('typed.embeddedValue', { model: embeddedValueName(s.declared) });
    if (BUILTIN_FIELD_TYPES.has(s.declared)) return plain(s);
    return say(s.list ? 'typed.fieldTypeList' : 'typed.fieldType', { a: article(s.declared), name: s.declared, type: s.type });
  };
  const comparable = (a: Seen, b: Seen) => a.model !== b.model && !(a.key && b.key);
  const isBuiltin = (s: Seen) => BUILTIN_FIELD_TYPES.has(s.declared);

  // A name that is free for a new field type; the same definition keeps one name
  const taken = new Set<string>([...BUILTIN_FIELD_TYPES, ...Object.keys(declaredTypes)]);
  const named = new Map<string, string>();
  const nameFor = (property: string, definitionKey: string): string => {
    const known = named.get(definitionKey);
    if (known) return known;
    let base = property.replace(/[^A-Za-z0-9_]/g, '');
    if (!/^[A-Za-z]/.test(base)) base = `type${base}`;
    base = base[0].toLowerCase() + base.slice(1);
    let name = base;
    for (let n = 2; taken.has(name); n++) name = n === 2 && !taken.has(`${base}Type`) ? `${base}Type` : `${base}${n}`;
    taken.add(name);
    named.set(definitionKey, name);
    return name;
  };

  const hints: CoherenceHint[] = [];
  const byName = new Map<string, Seen[]>();
  for (const s of seen) byName.set(s.property, [...(byName.get(s.property) ?? []), s]);

  for (const group of byName.values()) {
    if (group.length < 2) continue;
    for (const x of group) {
      // The same name, another type
      const different = group.filter((y) => comparable(x, y) && shape(y) !== shape(x));
      if (different.length > 0) {
        const byKind = new Map<string, { type: Wording; models: string[] }>();
        for (const y of different) {
          const type = describe(y);
          const kind = messageText(type);
          byKind.set(kind, { type, models: [...(byKind.get(kind)?.models ?? []), y.model] });
        }
        const elsewhere = [...byKind.values()].map(({ type, models }) => say('typed.in', { type, models: listed(models) }));
        hints.push({
          ...hintOf(x, 'sameNameType', say('sameNameType', { name: x.property, type: describe(x), elsewhere })),
          others: different.map(({ model, property }) => ({ model, property })),
        });
      }

      // The same name and type: checked there, not here
      if (x.rules.length > 0) continue;
      const checkedElsewhere = group.filter((y) => comparable(x, y) && shape(y) === shape(x) && y.rules.length > 0);
      if (checkedElsewhere.length === 0) continue;
      const source = checkedElsewhere[0];
      let fieldType: FieldTypeSuggestion | undefined;
      const values = { name: x.property, model: source.model };
      let wording: Wording;
      if (isModelReference(source.declared)) {
        wording = say('sameNameRules.reference', { ...values, type: modelReferenceName(source.declared) });
        fieldType = { name: source.declared, members: [{ model: x.model, property: x.property }] };
      } else if (!isBuiltin(source)) {
        wording = say('sameNameRules.fieldType', { ...values, a: article(source.declared), type: source.declared });
        fieldType = { name: source.declared, members: [{ model: x.model, property: x.property }] };
      } else {
        wording = say('sameNameRules.checked', { ...values, rules: listed(source.rules.map((r) => r.type)) });
        const key = `${shape(source)}|${canonical(source.own)}`;
        const members = group.filter((y) => isBuiltin(y) && shape(y) === shape(source)
          && (y.rules.length === 0 || canonical(y.own) === canonical(source.own)));
        fieldType = {
          name: nameFor(x.property, key),
          definition: { type: source.type, rules: source.own.map((r) => ({ ...r })) } as DrefFieldType,
          members: members.map(({ model, property }) => ({ model, property })),
        };
      }
      hints.push({
        ...hintOf(x, 'sameNameRules', wording),
        others: checkedElsewhere.map(({ model, property }) => ({ model, property })),
        fieldType,
      });
    }
  }

  // A field type of the property's own name that the property, still plain, does not use
  let fieldTypes: ReturnType<typeof resolveFieldTypes> | undefined;
  try {
    fieldTypes = resolveFieldTypes(domain);
  } catch {
    fieldTypes = undefined;
  }
  for (const x of seen) {
    const named = fieldTypes?.get(x.property);
    if (!named || !isBuiltin(x) || named.type !== x.type || (named.list && !x.list)) continue;
    // Plain, or writing out by hand exactly what the field type holds; other rules were written on purpose
    const repeats = x.own.length > 0 && canonical(x.own) === canonical(checks(named.rules));
    if (x.own.length > 0 && !repeats) continue;
    if (hints.some((h) => h.model === x.model && h.property === x.property && h.rule === 'sameNameRules')) continue;
    hints.push({
      ...hintOf(x, 'namedFieldType', repeats
        ? say('namedFieldType.repeated', { name: x.property })
        : say('namedFieldType.plain', { name: x.property, type: plain(x) })),
      others: [],
      fieldType: { name: x.property, members: [{ model: x.model, property: x.property }] },
    });
  }

  // The same rules written out on several properties: one field type would hold them
  const worthNaming = (s: Seen) => isBuiltin(s) && (s.own.length >= 2 || s.own.some((r) => r.type === 'pattern' || r.type === 'enum'));
  const repeated = new Map<string, Seen[]>();
  for (const s of seen.filter(worthNaming)) {
    const key = `${shape(s)}|${canonical(s.own)}`;
    repeated.set(key, [...(repeated.get(key) ?? []), s]);
  }
  for (const [key, group] of repeated) {
    if (group.length < 2) continue;
    const name = nameFor(group[0].property, key);
    const members = group.map(({ model, property }) => ({ model, property }));
    for (const x of group) {
      const others = group.filter((y) => y !== x);
      hints.push({
        ...hintOf(x, 'repeatedRules', say('repeatedRules', { name: x.property, rules: listed(x.own.map((r) => r.type)), others: listed(others.map(quoted)) })),
        others: others.map(({ model, property }) => ({ model, property })),
        fieldType: { name, definition: { type: x.type, rules: x.own.map((r) => ({ ...r })) } as DrefFieldType, members },
      });
    }
  }
  return hints;
}

/**
 * Follows a hint: makes the field type when it is a new one, and gives its type to each
 * property it names. A rule the field type now carries leaves the property; its other
 * rules (and `immutable`) stay. A property or model that is gone is passed over.
 */
export function applyFieldType(draft: DomainDraft, suggestion: FieldTypeSuggestion): DomainDraft {
  let next = draft;
  if (suggestion.definition && !(suggestion.name in next.fields)) next = setFieldType(next, suggestion.name, suggestion.definition);
  const carried = new Set(getRules(next.fields[suggestion.name]).map((r) => canonical([r])));
  for (const member of suggestion.members) {
    const m = next.models.findIndex((model) => model.name === member.model);
    const p = m < 0 ? -1 : next.models[m].properties.findIndex((prop) => prop.name === member.property);
    if (p < 0) continue;
    const rules = next.models[m].properties[p].rules.filter((r) => !carried.has(canonical([r])));
    next = updateProperty(next, m, p, { type: suggestion.name, rules });
  }
  return next;
}
