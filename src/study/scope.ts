import { order } from "../values.js";
import type { Assembly, Group } from "./groups.js";

export function groupFor(assembly: Assembly, fragment: string): Group | null {
  return assembly.groups.find(group => group.fragments.includes(fragment)) ?? null;
}

function sameValues(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => b[index] === value);
}

function showChange(before: Group | undefined, after: Group | undefined) {
  const a = new Set(before?.fragments ?? []);
  const b = new Set(after?.fragments ?? []);
  return {
    removed: Array.from(a).filter(fragment => !b.has(fragment)).sort(order),
    added: Array.from(b).filter(fragment => !a.has(fragment)).sort(order),
    priorEdges: before?.edges ?? [],
    currentEdges: after?.edges ?? [],
  };
}

export function compareGroups(before: Assembly, after: Assembly) {
  const a = new Map(before.groups.map(group => [group.id, group]));
  const b = new Map(after.groups.map(group => [group.id, group]));
  const changes = [];
  for (const key of Array.from(new Set([...a.keys(), ...b.keys()])).sort(order)) {
    const old = a.get(key);
    const current = b.get(key);
    if (old && current && sameValues(old.fragments, current.fragments)
        && sameValues(old.edges, current.edges) && old.maxResidual === current.maxResidual
        && sameValues(old.confidenceOffices, current.confidenceOffices)) {
      continue;
    }
    changes.push({
      group: key,
      state: old ? current ? "changed" : "removed" : "introduced",
      ...showChange(old, current),
    });
  }
  return { changes, previousPending: before.suspended, currentPending: after.suspended };
}

export function groupSelection(assembly: Assembly, chosen: readonly string[]) {
  const ids = new Set(chosen);
  if (ids.size !== chosen.length) {
    throw new RangeError("group selection contains a duplicate");
  }
  const groups = assembly.groups.filter(group => ids.has(group.id));
  const known = new Set(groups.map(group => group.id));
  return {
    groups, unknown: chosen.filter(group => !known.has(group)).sort(order),
    proposalIds: Array.from(new Set(groups.flatMap(group => group.edges))).sort(order),
  };
}
