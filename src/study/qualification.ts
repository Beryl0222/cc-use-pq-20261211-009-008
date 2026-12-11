import { describeFragment, describeLayer, describeProposal, evidence } from "../catalog/history.js";
import type { Catalog, Evidence, Proposal, Review } from "../catalog/history.js";
import { order } from "../values.js";
import { angularGap, verifyLot, type SiteRule } from "./rules.js";

type HeldReason =
  | "proposals-conflict" | "fragment-missing" | "fragment-conflict" | "measurement-changed"
  | "layer-missing" | "layer-conflict" | "different-site" | "different-lot" | "outside-study"
  | "fit-outside-tolerance" | "independent-review-missing" | "review-conflict" | "review-rejected";

export type Edges =
  | { status: "candidate"; pair: string; a: string; b: string; site: string; lot: string;
      residual: number; confirmations: string[]; evidence: Evidence[] }
  | { status: "held"; pair: string; reason: HeldReason; evidence: Evidence[] };

type ReviewState = {
  confirmations: string[];
  blocked: "review-conflict" | "review-rejected" | "independent-review-missing" | null;
  notes: Evidence[];
};

function independentReviews(proposals: Proposal[], reviews: Review[], needed: number): ReviewState {
  const offices = new Set(proposals.map(row => row.office));
  const eligible = new Set(proposals.map(item => item.proof));
  const after = proposals[0].received;
  const reviewed = new Map<string, Review[]>();
  for (const row of reviews) {
    if (offices.has(row.office) || !eligible.has(row.pointing) || row.received < after) {
      continue;
    }
    const previous = reviewed.get(row.office) ?? [];
    if (!previous.length || previous[0].received < row.received) {
      reviewed.set(row.office, [row]);
    } else if (previous[0].received === row.received) {
      previous.push(row);
    }
  }
  let conflict = false;
  let denied = false;
  const confirmations: string[] = [];
  const notes: Evidence[] = [];
  for (const office of Array.from(reviewed.keys()).sort(order)) {
    const group = reviewed.get(office)!;
    notes.push(...evidence(group));
    if (group.some(row => row.verdict !== group[0].verdict)) {
      conflict = true;
    } else if (group[0].verdict === "no_fit") {
      denied = true;
    } else {
      confirmations.push(office);
    }
  }
  const blocked = conflict ? "review-conflict" : denied ? "review-rejected"
    : confirmations.length < needed ? "independent-review-missing" : null;
  return { confirmations, blocked, notes };
}

export function qualifyEdge(catalog: Catalog, pair: string, sites: ReadonlyMap<string, SiteRule>): Edges {
  const proposal = describeProposal(catalog, pair);
  const refs = evidence(proposal.records);
  const held = (reason: HeldReason): Edges => ({ status: "held", pair, reason, evidence: refs });
  if (proposal.status !== "observed") {
    return held("proposals-conflict");
  }
  const { a, b, aProof, bProof, residual } = proposal.value;
  const left = describeFragment(catalog, a);
  const right = describeFragment(catalog, b);
  refs.push(...evidence(left.records), ...evidence(right.records));
  if (left.status === "contested" || right.status === "contested") {
    return held("fragment-conflict");
  }
  if (left.status === "absent" || right.status === "absent") {
    return held("fragment-missing");
  }
  if (!left.records.some(row => row.proof === aProof) || !right.records.some(row => row.proof === bProof)) {
    return held("measurement-changed");
  }
  const leftLayer = describeLayer(catalog, left.value.site, left.value.layer);
  const rightLayer = describeLayer(catalog, right.value.site, right.value.layer);
  refs.push(...evidence(leftLayer.records), ...evidence(rightLayer.records));
  if (leftLayer.status === "contested" || rightLayer.status === "contested") {
    return held("layer-conflict");
  }
  if (leftLayer.status === "absent" || rightLayer.status === "absent") {
    return held("layer-missing");
  }
  const lot = verifyLot(leftLayer.value, rightLayer.value, sites);
  if (!lot.allowed) {
    return held(lot.code);
  }
  const aMeasurement = left.value;
  const bMeasurement = right.value;
  if (Math.abs(aMeasurement.length - bMeasurement.length) > lot.rule.maxDifference
      || angularGap(aMeasurement.curve, bMeasurement.curve) > lot.rule.maxAngleDifference
      || residual > lot.rule.maxResidual) {
    return held("fit-outside-tolerance");
  }
  const review = independentReviews(proposal.records, catalog.reviews.get(pair) ?? [], lot.rule.independentOffices);
  refs.push(...review.notes);
  if (review.blocked) {
    return held(review.blocked);
  }
  return {
    status: "candidate", pair, a, b, site: left.value.site, lot: lot.lot, residual,
    confirmations: review.confirmations, evidence: refs,
  };
}
