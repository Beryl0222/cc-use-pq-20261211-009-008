import { fields, id, list, natural, order, positive, unique } from "../values.js";
import type { Layer } from "../catalog/history.js";

export interface SiteRule {
  site: string;
  permittedLots: string[];
  maxDifference: number;
  maxAngleDifference: number;
  maxResidual: number;
  independentOffices: number;
}

export interface StudyPolicy {
  sites: SiteRule[];
  maxGroupSize: number;
  maxProposals: number;
}

function complete(record: unknown, expected: string[], scope: string) {
  const input = fields(record, expected, scope);
  if (expected.some(key => !Object.hasOwn(input, key))) {
    throw new RangeError(scope + " is missing required values");
  }
  return input;
}

export function parsePolicy(input: unknown): StudyPolicy {
  const record = complete(input, ["sites", "maxGroupSize", "maxProposals"], "policy");
  const sites = list(record.sites, 100, item => {
    const row = complete(item,
      ["site", "permittedLots", "maxDifference", "maxAngleDifference", "maxResidual", "independentOffices"],
      "site policy");
    const permittedLots = list(row.permittedLots, 256, lot => id(lot, "lot")).sort(order);
    unique(permittedLots, lot => lot, "lot");
    if (permittedLots.length === 0) {
      throw new RangeError("site must declare admissible lots");
    }
    return {
      site: id(row.site, "site"),
      permittedLots,
      maxDifference: natural(row.maxDifference, "maximum length difference", 100_000),
      maxAngleDifference: natural(row.maxAngleDifference, "maximum angle difference", 1800),
      maxResidual: natural(row.maxResidual, "maximum edge residual", 100_000),
      independentOffices: positive(row.independentOffices, "independent offices", 12),
    };
  }).sort((a, b) => order(a.site, b.site));
  if (sites.length === 0) {
    throw new RangeError("missing site policies");
  }
  unique(sites, site => site.site, "site policy");
  const maxGroupSize = positive(record.maxGroupSize, "maximum group size", 256);
  if (maxGroupSize < 2) {
    throw new RangeError("maximum group size must be at least two");
  }
  return { sites, maxGroupSize, maxProposals: positive(record.maxProposals, "maximum proposals", 6000) };
}

export type LotDecision =
  | { allowed: false; code: "different-site" | "different-lot" | "outside-study" }
  | { allowed: true; rule: SiteRule; lot: string };

export function verifyLot(a: Layer, b: Layer, policies: ReadonlyMap<string, SiteRule>): LotDecision {
  if (a.site !== b.site) {
    return { allowed: false, code: "different-site" };
  }
  if (a.lot !== b.lot) {
    return { allowed: false, code: "different-lot" };
  }
  const rule = policies.get(a.site);
  if (rule === undefined || !rule.permittedLots.includes(a.lot)) {
    return { allowed: false, code: "outside-study" };
  }
  return { allowed: true, rule, lot: a.lot };
}

export function angularGap(a: number, b: number): number {
  const angle = Math.abs(a - b) % 3600;
  return Math.min(angle, 3600 - angle);
}
