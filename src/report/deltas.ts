import { order } from "../values.js";
import { readReceipt } from "./receipt.js";

function referenceNames(items: { channel: string; start: number; end: number; proof: string }[]): Set<string> {
  return new Set(items.map(ref => [ref.channel, ref.start, ref.end, ref.proof].join("/")));
}

function subtraction(first: Set<string>, second: Set<string>): string[] {
  return Array.from(first).filter(name => !second.has(name)).sort(order);
}

export function compareReceipts(a: unknown, b: unknown) {
  const before = readReceipt(a);
  const after = readReceipt(b);
  if (before.policy !== after.policy) {
    return { comparable: false as const, reason: "policy-changed" };
  }
  if (before.cutoff > after.cutoff) {
    return { comparable: false as const, reason: "invalid-cutoffs" };
  }
  const older = new Map(before.sources.map(source => [source.channel, source]));
  const newer = new Map(after.sources.map(source => [source.channel, source]));
  const changes = [];
  for (const channel of Array.from(new Set([...older.keys(), ...newer.keys()])).sort(order)) {
    const first = older.get(channel);
    const second = newer.get(channel);
    if (!first || !second || first.proof !== second.proof || first.office !== second.office) {
      changes.push({
        channel, previous: first?.proof ?? null, current: second?.proof ?? null,
        previousOffice: first?.office ?? null, currentOffice: second?.office ?? null,
      });
    }
  }
  const old = new Map(before.exhibits.map(entry => [entry.group.id, referenceNames(entry.evidence)]));
  const current = new Map(after.exhibits.map(entry => [entry.group.id, referenceNames(entry.evidence)]));
  const decisions = Array.from(new Set([...old.keys(), ...current.keys()])).sort(order).flatMap((group) => {
    const a = old.get(group) ?? new Set<string>();
    const b = current.get(group) ?? new Set<string>();
    const gone = subtraction(a, b);
    const added = subtraction(b, a);
    return gone.length || added.length ? [{ group, gone, added }] : [];
  });
  return { comparable: true as const, changes, decisions };
}
