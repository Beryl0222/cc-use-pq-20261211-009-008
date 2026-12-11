import type { Archive } from "../study/assessment.js";
import { assess } from "../study/assessment.js";
import type { StudyPolicy } from "../study/rules.js";
import { compareGroups } from "../study/scope.js";
import { diffArchives } from "../catalog/audit.js";
import { order } from "../values.js";

export function compareStudies(before: Archive, after: Archive, policy: StudyPolicy, cutoff: number) {
  const first = assess(before, policy, cutoff);
  const next = assess(after, policy, cutoff);
  const old = new Map(first.unresolved.map(edge => [edge.pair, edge.reason]));
  const recent = new Map(next.unresolved.map(edge => [edge.pair, edge.reason]));
  const holds = [];
  for (const id of Array.from(new Set([...old.keys(), ...recent.keys()])).sort(order)) {
    const prior = old.get(id) ?? null;
    const current = recent.get(id) ?? null;
    if (prior !== current) {
      holds.push({ pair: id, prior, current });
    }
  }
  return {
    cutoff,
    originals: diffArchives(before, after, cutoff),
    assembly: compareGroups(first, next),
    holds,
    fractures: { before: first.damaged, after: next.damaged },
  };
}
