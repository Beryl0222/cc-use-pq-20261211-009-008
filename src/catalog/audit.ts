import type { Archive } from "../study/assessment.js";
import type { Entry, Stamp } from "../intake.js";
import { id, natural, order } from "../values.js";

const kinds = ["layer", "fragment", "pair", "review"] as const;
type Kind = Entry["type"];

export interface ChannelHealth {
  channel: string;
  office: string;
  bytes: number;
  visible: Record<Kind, number>;
  late: number;
  defects: number;
  firstIssue: number | null;
}

export function inventoryHealth(archive: Archive, cutoff: number): ChannelHealth[] {
  natural(cutoff, "cutoff");
  const channels = new Map<string, ChannelHealth>();
  for (const item of archive.stamps) {
    const visible = Object.fromEntries(kinds.map(kind => [kind, 0])) as Record<Kind, number>;
    channels.set(item.channel, {
      channel: item.channel, office: item.office, bytes: item.size,
      visible, late: 0, defects: 0, firstIssue: null,
    });
  }
  for (const item of archive.events) {
    const group = channels.get(item.range.channel);
    if (!group || item.received > cutoff) {
      if (group) {
        group.late++;
      }
    } else {
      group.visible[item.type]++;
    }
  }
  for (const item of archive.faults) {
    const group = channels.get(item.range.channel);
    if (group) {
      group.defects++;
      group.firstIssue = group.firstIssue === null ? item.range.start : Math.min(group.firstIssue, item.range.start);
    }
  }
  return Array.from(channels.values()).sort((a, b) => order(a.channel, b.channel));
}

export type ArchiveDiff =
  | { scope: "source"; channel: string; state: "added" | "removed" | "replaced"; previous?: Stamp; current?: Stamp }
  | { scope: "record"; proof: string; kind: Kind; before: string[]; current: string[] };

function records(archive: Archive, cutoff: number): Map<string, { kind: Kind; origins: Set<string> }> {
  const found = new Map<string, { kind: Kind; origins: Set<string> }>();
  for (const entry of archive.events) {
    if (entry.received > cutoff) {
      continue;
    }
    const key = entry.type + "/" + entry.proof;
    const row = found.get(key) ?? { kind: entry.type, origins: new Set<string>() };
    row.origins.add(entry.range.channel + ":" + entry.range.start + ":" + entry.range.end);
    found.set(key, row);
  }
  return found;
}

export function diffArchives(before: Archive, after: Archive, cutoff: number): ArchiveDiff[] {
  natural(cutoff, "cutoff");
  const older = new Map(before.stamps.map(stamp => [stamp.channel, stamp]));
  const newer = new Map(after.stamps.map(stamp => [stamp.channel, stamp]));
  const result: ArchiveDiff[] = [];
  for (const channel of Array.from(new Set([...older.keys(), ...newer.keys()])).sort(order)) {
    const previous = older.get(channel);
    const current = newer.get(channel);
    if (!previous && current) {
      result.push({ scope: "source", channel, state: "added", current });
    } else if (previous && !current) {
      result.push({ scope: "source", channel, state: "removed", previous });
    } else if (previous && current && (previous.proof !== current.proof || previous.office !== current.office)) {
      result.push({ scope: "source", channel, state: "replaced", previous, current });
    }
  }
  const a = records(before, cutoff);
  const b = records(after, cutoff);
  for (const key of Array.from(new Set([...a.keys(), ...b.keys()])).sort(order)) {
    const prior = a.get(key);
    const subsequent = b.get(key);
    const left = Array.from(prior?.origins ?? []).sort(order);
    const right = Array.from(subsequent?.origins ?? []).sort(order);
    if (left.length !== right.length || left.some((source, index) => source !== right[index])) {
      result.push({ scope: "record", proof: key.slice(key.indexOf("/") + 1),
        kind: (prior ?? subsequent)!.kind, before: left, current: right });
    }
  }
  return result;
}

export function sourceTimeline(archive: Archive, query: string, from: number, through: number) {
  id(query, "channel");
  natural(from, "first intake moment");
  natural(through, "last intake moment");
  if (from > through) {
    throw new RangeError("reversed intake moments");
  }
  const source = archive.stamps.find(item => item.channel === query);
  if (!source) {
    return { available: false as const };
  }
  const events = archive.events.filter(item => item.range.channel === query && from <= item.received && item.received <= through)
    .sort((a, b) => a.received - b.received || a.range.start - b.range.start);
  return {
    available: true as const, source, from, through, events,
    issues: archive.faults.filter(item => item.range.channel === query),
  };
}
