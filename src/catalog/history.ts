import type { Entry, Stamp } from "../intake.js";
import type { Range } from "../frames.js";
import { order } from "../values.js";

export type Evidence = Range & { office: string; proof: string; received: number };
export type Layer = Extract<Entry, { type: "layer" }>;
export type Fragment = Extract<Entry, { type: "fragment" }>;
export type Proposal = Extract<Entry, { type: "pair" }>;
export type Review = Extract<Entry, { type: "review" }>;

export type Reading<T> =
  | { status: "absent"; records: [] }
  | { status: "contested"; records: T[] }
  | { status: "observed"; records: T[]; value: T };

export interface Catalog {
  cutoff: number;
  sources: Stamp[];
  layers: Map<string, Layer[]>;
  fragments: Map<string, Fragment[]>;
  proposals: Map<string, Proposal[]>;
  reviews: Map<string, Review[]>;
}

export function layerKey(site: string, layer: string): string {
  return site + "/" + layer;
}

function recordOrder(a: Entry, b: Entry): number {
  return a.received - b.received || order(a.range.channel, b.range.channel)
    || a.range.start - b.range.start || order(a.office, b.office) || order(a.proof, b.proof);
}

function record<T extends Entry>(groups: Map<string, T[]>, key: string, entry: T): void {
  const values = groups.get(key);
  if (values) {
    values.push(entry);
  } else {
    groups.set(key, [entry]);
  }
}

export function evidence(entries: readonly Entry[]): Evidence[] {
  return entries.map(entry => ({
    ...entry.range,
    office: entry.office,
    proof: entry.proof,
    received: entry.received,
  }));
}

export function buildCatalog(input: readonly Entry[], sources: readonly Stamp[], cutoff: number): Catalog {
  if (!Number.isSafeInteger(cutoff) || cutoff < 0 || cutoff > 1_000_000_000) {
    throw new RangeError("invalid study cutoff");
  }
  if (input.length > 30_000 || sources.length > 50) {
    throw new RangeError("study catalog exceeds archive limits");
  }
  const catalog: Catalog = {
    cutoff,
    sources: [...sources].sort((a, b) => order(a.channel, b.channel)),
    layers: new Map(),
    fragments: new Map(),
    proposals: new Map(),
    reviews: new Map(),
  };
  for (const entry of [...input].sort(recordOrder)) {
    if (entry.received > cutoff) {
      continue;
    }
    switch (entry.type) {
      case "layer":
        record(catalog.layers, layerKey(entry.site, entry.layer), entry);
        break;
      case "fragment":
        record(catalog.fragments, entry.fragment, entry);
        break;
      case "pair":
        record(catalog.proposals, entry.pair, entry);
        break;
      case "review":
        record(catalog.reviews, entry.pair, entry);
        break;
    }
  }
  return catalog;
}

export function resolveLatest<T extends Entry>(
  records: readonly T[], identify: (entry: T) => string,
): Reading<T> {
  const last = records.at(-1);
  if (!last) {
    return { status: "absent", records: [] };
  }
  const latest: T[] = [];
  for (let i = records.length - 1; i >= 0 && records[i].received === last.received; i--) {
    latest.push(records[i]);
  }
  latest.reverse();
  const identity = identify(last);
  if (latest.some(entry => identify(entry) !== identity)) {
    return { status: "contested", records: latest };
  }
  return { status: "observed", records: latest, value: latest[0] };
}

export function describeLayer(catalog: Catalog, site: string, layer: string): Reading<Layer> {
  return resolveLatest(catalog.layers.get(layerKey(site, layer)) ?? [], row => row.lot);
}

export function describeFragment(catalog: Catalog, fragment: string): Reading<Fragment> {
  return resolveLatest(catalog.fragments.get(fragment) ?? [], row =>
    [row.site, row.layer, row.length, row.curve, row.color].join("/"));
}

export function describeProposal(catalog: Catalog, pair: string): Reading<Proposal> {
  return resolveLatest(catalog.proposals.get(pair) ?? [], row =>
    [row.a, row.b, row.aProof, row.bProof, row.residual].join("/"));
}
