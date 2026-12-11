import { buildCatalog, describeFragment, describeLayer } from "../catalog/history.js";
import { intake, type Entry, type Stamp } from "../intake.js";
import type { Range } from "../frames.js";
import { compareGroups, groupFor } from "./scope.js";
import { parsePolicy, type StudyPolicy } from "./rules.js";
import { qualifyEdge, type Edges } from "./qualification.js";
import { assemble, type Assembly } from "./groups.js";
import { id, order } from "../values.js";

export interface Archive {
  stamps: Stamp[];
  events: Entry[];
  faults: { range: Range; error: string }[];
}

export interface Report extends Assembly {
  cutoff: number;
  considered: number;
  unresolved: Extract<Edges, { status: "held" }>[];
  accepted: Extract<Edges, { status: "candidate" }>[];
  unplaced: string[];
  skippedLater: number;
  damaged: Archive["faults"];
}

export function assess(input: Archive, inputPolicy: StudyPolicy, cutoff: number): Report {
  const policy = parsePolicy(inputPolicy);
  const catalog = buildCatalog(input.events, input.stamps, cutoff);
  if (catalog.proposals.size > policy.maxProposals) {
    throw new RangeError("proposal count exceeds study budget");
  }
  const rights = new Map(policy.sites.map(rule => [rule.site, rule]));
  let referenceCount = 0;
  const edges = Array.from(catalog.proposals.keys()).sort(order).map(pair => {
    const edge = qualifyEdge(catalog, pair, rights);
    referenceCount += edge.evidence.length;
    if (referenceCount > 100_000) {
      throw new RangeError("study evidence exceeds reference budget");
    }
    return edge;
  });
  const assembly = assemble(edges, policy.maxGroupSize);
  const placed = new Set(assembly.groups.flatMap(group => group.fragments));
  return {
    ...assembly,
    cutoff,
    considered: edges.length,
    accepted: edges.filter((edge): edge is Extract<Edges, { status: "candidate" }> => edge.status === "candidate"),
    unresolved: edges.filter((edge): edge is Extract<Edges, { status: "held" }> => edge.status === "held"),
    unplaced: Array.from(catalog.fragments.keys()).sort(order).filter(fragment => !placed.has(fragment)),
    skippedLater: input.events.filter(row => row.received > cutoff).length,
    damaged: [...input.faults],
  };
}

export async function assessInventory(path: string, policy: StudyPolicy, cutoff: number, chunk: number) {
  const archive = await intake(path, chunk);
  return assess(archive, policy, cutoff);
}

export function lookUpFragment(archive: Archive, policy: StudyPolicy, cutoff: number, tag: string) {
  const fragment = id(tag, "fragment");
  const catalog = buildCatalog(archive.events, archive.stamps, cutoff);
  const sample = describeFragment(catalog, fragment);
  const place = sample.status === "observed" ? describeLayer(catalog, sample.value.site, sample.value.layer) : null;
  const report = assess(archive, policy, cutoff);
  return {
    fragment, sample, place,
    group: groupFor(report, fragment),
    proposed: report.accepted.filter(edge => edge.a === fragment || edge.b === fragment).map(item => item.pair),
  };
}

export function difference(archive: Archive, policy: StudyPolicy, before: number, after: number) {
  if (before >= after) {
    throw new RangeError("the earlier cutoff precedes the comparison cutoff");
  }
  const older = assess(archive, policy, before);
  const newer = assess(archive, policy, after);
  return compareGroups(older, newer);
}
