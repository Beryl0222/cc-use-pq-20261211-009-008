import { buildCatalog, describeProposal, evidence, type Review } from "../catalog/history.js";
import type { Archive } from "./assessment.js";
import { id, order } from "../values.js";

export type ReviewClass = "independent" | "same-office" | "old-proposal" | "premature" | "proposal-unsettled";

export interface ReviewLine {
  office: string;
  verdicts: Review["verdict"][];
  classification: ReviewClass;
  lastReceived: number;
  originalRanges: ReturnType<typeof evidence>;
}

function groups(reviews: Review[]): Map<string, Review[]> {
  const index = new Map<string, Review[]>();
  for (const row of reviews) {
    const current = index.get(row.office);
    if (current) {
      current.push(row);
    } else {
      index.set(row.office, [row]);
    }
  }
  return index;
}

export function reviewMap(archive: Archive, pair: string, cutoff: number) {
  id(pair, "proposal");
  const catalog = buildCatalog(archive.events, archive.stamps, cutoff);
  const proposal = describeProposal(catalog, pair);
  const rows = catalog.reviews.get(pair) ?? [];
  const offices = new Set(proposal.records.map(row => row.office));
  const current = new Set(proposal.records.map(row => row.proof));
  const boards: ReviewLine[] = [];
  for (const [office, entries] of groups(rows)) {
    const byStatus = new Map<ReviewClass, Review[]>();
    for (const entry of entries) {
      let classification: ReviewClass;
      if (proposal.status !== "observed") {
        classification = "proposal-unsettled";
      } else if (offices.has(entry.office)) {
        classification = "same-office";
      } else if (!current.has(entry.pointing)) {
        classification = "old-proposal";
      } else if (entry.received < proposal.value.received) {
        classification = "premature";
      } else {
        classification = "independent";
      }
      const list = byStatus.get(classification) ?? [];
      list.push(entry);
      byStatus.set(classification, list);
    }
    for (const [classification, details] of byStatus) {
      const lastReceived = details.at(-1)!.received;
      const latest = details.filter(item => item.received === lastReceived);
      boards.push({
        office,
        classification,
        verdicts: Array.from(new Set(latest.map(row => row.verdict))).sort(order),
        lastReceived,
        originalRanges: evidence(latest),
      });
    }
  }
  boards.sort((a, b) => order(a.office, b.office) || order(a.classification, b.classification));
  return { pair, cutoff, proposal: proposal.status, boards, proposals: evidence(proposal.records) };
}
