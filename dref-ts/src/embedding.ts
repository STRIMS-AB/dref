import type { DomainModel, DrefProperty } from './types.js';
import { embeddedValueName, isEmbeddedValue } from './model.js';

/** How many properties a model that holds values may have when it is opened out. */
export const MAX_OPENED_PROPERTIES = 1000;

/** How the models of a domain hold each other's values. */
export interface Embedding {
  /** Whether a model and a value model it holds are on one loop: each leads to the other. */
  onLoop(holder: string, value: string): boolean;
  /**
   * How many properties a model has when every value is opened out into its own properties. A
   * property that holds a value counts for the size of its value model, any other for 1. NaN for
   * a model on a loop or that leads into one: it has no size.
   */
  sizeOf(model: DomainModel): number;
}

/**
 * Finds the loops and the sizes in one visit to each model, without recursion and without
 * opening anything out: a value model that is held in a million places is measured once.
 *
 * This is Tarjan's algorithm. A model visited is kept `open` until everything it leads to is
 * done. When nothing it leads to goes back further than itself, the models still open since
 * then are one group: they lead to each other, or the group is the model alone.
 */
export function measureEmbedding(byName: ReadonlyMap<string, DomainModel>): Embedding {
  const visitedAt = new Map<string, number>();
  const leadsBackTo = new Map<string, number>();
  const groupOf = new Map<string, number>();
  const sizes = new Map<string, number>();
  const open: string[] = [];
  let groups = 0;

  const heldBy = (property: DrefProperty): string | undefined => {
    const value = isEmbeddedValue(property.type) ? embeddedValueName(property.type) : undefined;
    return value !== undefined && byName.has(value) ? value : undefined;
  };
  const sizeOf = (model: DomainModel): number => {
    let size = 0;
    for (const property of model.properties ?? []) {
      const value = heldBy(property);
      size += value === undefined ? 1 : sizes.get(value)!;
    }
    return size;
  };
  const back = (name: string, to: number): void => {
    leadsBackTo.set(name, Math.min(leadsBackTo.get(name)!, to));
  };
  const visit = (name: string) => {
    leadsBackTo.set(name, visitedAt.size);
    visitedAt.set(name, visitedAt.size);
    open.push(name);
    return { name, values: (byName.get(name)!.properties ?? []).flatMap((p) => heldBy(p) ?? []), next: 0 };
  };

  for (const start of byName.keys()) {
    if (visitedAt.has(start)) continue;
    const path = [visit(start)];
    while (path.length > 0) {
      const at = path[path.length - 1];
      if (at.next < at.values.length) {
        const value = at.values[at.next++];
        if (!visitedAt.has(value)) path.push(visit(value));
        else if (!groupOf.has(value)) back(at.name, visitedAt.get(value)!);
        continue;
      }
      path.pop();
      if (path.length > 0) back(path[path.length - 1].name, leadsBackTo.get(at.name)!);
      if (leadsBackTo.get(at.name) !== visitedAt.get(at.name)) continue;
      const group = open.splice(open.lastIndexOf(at.name));
      const loops = group.length > 1 || at.values.includes(at.name);
      for (const name of group) groupOf.set(name, groups);
      for (const name of group) sizes.set(name, loops ? NaN : sizeOf(byName.get(name)!));
      groups++;
    }
  }

  return {
    onLoop: (holder, value) => holder === value || (groupOf.has(holder) && groupOf.get(holder) === groupOf.get(value)),
    sizeOf
  };
}
