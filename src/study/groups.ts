import { order } from "../values.js";
import type { Edges } from "./qualification.js";

type Candidate = Extract<Edges, { status: "candidate" }>;

export type Group = {
  id: string;
  site: string;
  lot: string;
  fragments: string[];
  edges: string[];
  maxResidual: number;
  confidenceOffices: string[];
};

export interface GroupHold {
  site: string;
  lot: string;
  fragments: string[];
  proposals: string[];
  reason: "too-many-fragments" | "ambiguous-cycle" | "contested-edge";
}

export type Assembly = {
  groups: Group[];
  suspended: GroupHold[];
};

function sectionKey(edge: Candidate): string {
  return edge.site + "/" + edge.lot;
}

function indexEdges(edges: Candidate[]): Map<string, Candidate[]> {
  const index = new Map<string, Candidate[]>();
  for (const edge of edges) {
    for (const key of [edge.a, edge.b]) {
      const neighbors = index.get(key) ?? [];
      neighbors.push(edge);
      index.set(key, neighbors);
    }
  }
  return index;
}

function connectedParts(edges: Candidate[]) {
  const index = indexEdges(edges);
  const seen = new Set<string>();
  const parts: { vertices: string[]; edges: Candidate[] }[] = [];
  for (const seed of Array.from(index.keys()).sort(order)) {
    if (seen.has(seed)) {
      continue;
    }
    const work = [seed];
    const ids = new Map<string, Candidate>();
    seen.add(seed);
    for (let i = 0; i < work.length; i++) {
      for (const edge of index.get(work[i]) ?? []) {
        ids.set(edge.pair, edge);
        const other = edge.a === work[i] ? edge.b : edge.a;
        if (!seen.has(other)) {
          seen.add(other);
          work.push(other);
        }
      }
    }
    parts.push({ vertices: work.sort(order), edges: Array.from(ids.values()) });
  }
  return parts;
}

function edgeLabel(edge: Candidate): string {
  return [edge.a, edge.b].sort(order).join("/");
}

export function assemble(edges: Edges[], maxGroupSize: number): Assembly {
  const partitions = new Map<string, Candidate[]>();
  const groups: Group[] = [];
  const suspended: GroupHold[] = [];
  for (const edge of edges) {
    if (edge.status !== "candidate") {
      continue;
    }
    const key = sectionKey(edge);
    const bucket = partitions.get(key) ?? [];
    bucket.push(edge);
    partitions.set(key, bucket);
  }
  for (const key of Array.from(partitions.keys()).sort(order)) {
    for (const part of connectedParts(partitions.get(key)!)) {
      const { site, lot } = part.edges[0];
      const ids = part.edges.map(edge => edge.pair).sort(order);
      const physicalEdges = new Set(part.edges.map(edgeLabel));
      const state = part.vertices.length > maxGroupSize ? "too-many-fragments"
        : physicalEdges.size !== part.edges.length ? "contested-edge"
        : physicalEdges.size >= part.vertices.length ? "ambiguous-cycle"
        : null;
      if (state) {
        suspended.push({ site, lot, fragments: part.vertices, proposals: ids, reason: state });
      } else {
        const maxResidual = part.edges.reduce((maximum, edge) => Math.max(maximum, edge.residual), 0);
        const confidenceOffices = Array.from(new Set(part.edges.flatMap(edge => edge.confirmations))).sort(order);
        groups.push({
          id: site + "/" + lot + "/" + part.vertices[0],
          site,
          lot,
          fragments: part.vertices,
          edges: ids,
          maxResidual,
          confidenceOffices,
        });
      }
    }
  }
  return { groups, suspended };
}
