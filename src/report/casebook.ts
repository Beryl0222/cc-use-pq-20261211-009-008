import { describeFragment, buildCatalog } from "../catalog/history.js";
import { qualifyEdge } from "../study/qualification.js";
import { parsePolicy, type StudyPolicy } from "../study/rules.js";
import { assess, type Archive } from "../study/assessment.js";
import { groupSelection } from "../study/scope.js";
import { id, natural, order, unique } from "../values.js";

export function dossier(archive: Archive, policy: StudyPolicy, cutoff: number, pair: string) {
  id(pair, "proposal");
  const rules = parsePolicy(policy);
  const catalog = buildCatalog(archive.events, archive.stamps, cutoff);
  if (!catalog.proposals.has(pair)) {
    return { known: false as const, pair };
  }
  const accepted = qualifyEdge(catalog, pair, new Map(rules.sites.map(row => [row.site, row])));
  const fragments = new Set((catalog.proposals.get(pair) ?? []).flatMap(row => [row.a, row.b]));
  return {
    known: true as const,
    cutoff, evidence: accepted,
    related: Array.from(fragments).sort(order).map(fragment => ({ fragment, status: describeFragment(catalog, fragment) })),
    reviews: catalog.reviews.get(pair) ?? [],
  };
}

export function selectExhibits(archive: Archive, policy: StudyPolicy, cutoff: number, requested: string[], budget: number) {
  natural(budget, "evidence range budget", 30_000);
  if (requested.length > 6000 || requested.length === 0) {
    throw new RangeError("choose between one and 6000 exhibits");
  }
  unique(requested, group => group, "exhibit");
  const summary = assess(archive, policy, cutoff);
  const chosen = groupSelection(summary, requested);
  if (chosen.unknown.length) {
    return { deliverable: false as const, reason: "unknown-exhibits", groups: chosen.unknown };
  }
  const selectedIds = new Set(chosen.proposalIds);
  const needed = new Map<string, (typeof summary.accepted)[number]["evidence"][number]>();
  for (const proposal of summary.accepted) {
    if (selectedIds.has(proposal.pair)) {
      for (const record of proposal.evidence) {
        needed.set([record.channel, record.start, record.end].join("/"), record);
      }
    }
  }
  const ranges = Array.from(needed.values()).sort((a, b) => order(a.channel, b.channel) || a.start - b.start);
  if (ranges.length > budget) {
    return { deliverable: false as const, reason: "ranges-exceed-budget", required: ranges.length };
  }
  return { deliverable: true as const, groups: chosen.groups, ranges };
}
