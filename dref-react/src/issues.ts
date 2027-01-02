import { coherenceHints, locateErrors } from '@dref/validator';
import type { CoherenceHint, DocumentError, DomainDocument, ValidationError, ValidationResult, Wording } from '@dref/validator';

export type IssueTarget =
  | { kind: 'domain' }
  | { kind: 'scope'; index: number }
  | { kind: 'model'; index: number; property?: string; mapping?: number };

export interface ComposerIssue {
  severity: 'error' | 'warning';
  target: IssueTarget;
  field: string;
  rule: string;
  /** In English, as the validator says it. */
  message: string;
  /** What the message says, for `messageText` of `@dref/validator` to say it in another language. */
  wording?: Wording;
}

export interface IssueIndex {
  all: ComposerIssue[];
  domain: ComposerIssue[];
  byScope: Map<number, ComposerIssue[]>;
  byModel: Map<number, ComposerIssue[]>;
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/** Where the models disagree or repeat each other, by the model each hint is about. */
export interface HintIndex {
  all: CoherenceHint[];
  byModel: Map<number, CoherenceHint[]>;
}

export const NO_HINTS: HintIndex = { all: [], byModel: new Map() };

/**
 * The domain's coherence hints, for the designer to show beside the model they are
 * about. They are not issues: the document is valid with them, and they change neither
 * the status nor what can be saved.
 */
export function indexHints(doc: DomainDocument): HintIndex {
  const all = safe(() => coherenceHints(doc), [] as CoherenceHint[]);
  if (all.length === 0) return NO_HINTS;
  const indexOf = new Map((doc.models ?? []).map((m, i) => [m.name, i] as const));
  const byModel = new Map<number, CoherenceHint[]>();
  for (const hint of all) {
    const index = indexOf.get(hint.model);
    if (index !== undefined) byModel.set(index, [...(byModel.get(index) ?? []), hint]);
  }
  return { all, byModel };
}

/** The part of the designer that shows the place of an error. */
function targetOf(doc: DomainDocument, { scope, model, property, mapping }: DocumentError): IssueTarget {
  if (scope !== undefined) return { kind: 'scope', index: scope };
  if (model === undefined) return { kind: 'domain' };
  const name = property === undefined ? undefined : (doc.models?.[model]?.properties?.[property]?.name ?? '');
  return { kind: 'model', index: model, property: name, mapping };
}

/**
 * The errors of the domain by the element that has them (the domain, a scope, a model, one of
 * its properties or mappings), so the designer can count them in the sidebar and mark the row.
 * `extra` is what a host's own validator found: what DRef does not report itself is shown on
 * the domain, because only the host knows its place.
 */
export function indexIssues(doc: DomainDocument, extra?: ValidationResult): IssueIndex {
  const all = safe(() => locateErrors(doc), []).map(
    (e): ComposerIssue => ({ severity: 'error', target: targetOf(doc, e), field: e.field, rule: e.rule, message: e.message, wording: e.wording })
  );

  const known = new Set(all.map((i) => i.message));
  const add = (severity: ComposerIssue['severity']) => (e: ValidationError): void => {
    if (known.has(e.message)) return;
    known.add(e.message);
    all.push({ severity, target: { kind: 'domain' }, ...e });
  };
  extra?.errors.forEach(add('error'));
  extra?.warnings.forEach(add('warning'));

  const index: IssueIndex = { all, domain: [], byScope: new Map(), byModel: new Map() };
  for (const issue of all) {
    const { target } = issue;
    if (target.kind === 'domain') {
      index.domain.push(issue);
      continue;
    }
    const byIndex = target.kind === 'scope' ? index.byScope : index.byModel;
    const list = byIndex.get(target.index);
    if (list) list.push(issue);
    else byIndex.set(target.index, [issue]);
  }
  return index;
}
