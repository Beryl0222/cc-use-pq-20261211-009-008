import { digest } from "../frames.js";
import type { Stamp } from "../intake.js";
import { canonical, fields, id, list, natural, order, sha, unique } from "../values.js";
import type { Evidence } from "../catalog/history.js";
import { assess, type Archive } from "../study/assessment.js";
import type { Group } from "../study/groups.js";
import { parsePolicy, type StudyPolicy } from "../study/rules.js";

export type ReceiptGroup = {
  group: Group;
  evidence: Evidence[];
};

export interface ReceiptBody {
  version: 1;
  cutoff: number;
  policy: string;
  sources: Stamp[];
  exhibits: ReceiptGroup[];
}

export interface Receipt extends ReceiptBody {
  checksum: string;
}

const scopePattern = /^[A-Za-z][A-Za-z0-9_-]{0,63}(\/[A-Za-z][A-Za-z0-9_-]{0,63}){2}$/;
const key = (ref: Evidence) => ref.channel + "/" + ref.start + "/" + ref.end;
const byRef = (a: Evidence, b: Evidence) => order(a.channel, b.channel) || a.start - b.start || a.end - b.end;

function exact(value: unknown, names: string[], field: string) {
  const row = fields(value, names, field);
  if (!names.every(name => Object.hasOwn(row, name))) {
    throw new Error(field + " does not have all required fields");
  }
  return row;
}

function bodyDigest(value: ReceiptBody): string {
  return digest(canonical(value));
}

function exhibitEvidence(group: Group, accepted: Map<string, ReturnType<typeof assess>["accepted"][number]>) {
  const refs = new Map<string, Evidence>();
  for (const edge of group.edges) {
    const item = accepted.get(edge)!;
    for (const ref of item.evidence) {
      const previous = refs.get(key(ref));
      if (previous && (previous.proof !== ref.proof || previous.office !== ref.office)) {
        throw new Error("incompatible evidence at the same physical range");
      }
      refs.set(key(ref), ref);
    }
  }
  return Array.from(refs.values()).sort(byRef);
}

export function issueReceipt(archive: Archive, rawPolicy: StudyPolicy, cutoff: number): Receipt {
  const policy = parsePolicy(rawPolicy);
  const report = assess(archive, policy, cutoff);
  if (report.groups.length === 0) {
    throw new Error("no confirmed exhibit in the supplied study");
  }
  const sources = [...archive.stamps].sort((a, b) => order(a.channel, b.channel));
  unique(sources, source => source.channel, "source");
  const accepted = new Map(report.accepted.map(item => [item.pair, item]));
  const body: ReceiptBody = {
    version: 1, cutoff, policy: digest(canonical(policy)), sources,
    exhibits: report.groups.map(group => ({ group, evidence: exhibitEvidence(group, accepted) })),
  };
  return { ...body, checksum: bodyDigest(body) };
}

function readSource(input: unknown): Stamp {
  const row = exact(input, ["channel", "office", "size", "proof"], "source");
  return {
    channel: id(row.channel, "channel"),
    office: id(row.office, "office"),
    size: natural(row.size, "source byte length", 8 * 1024 * 1024),
    proof: sha(row.proof, "source digest"),
  };
}

function parseOrderIds(raw: unknown, limit: number, field: string): string[] {
  const names = list(raw, limit, item => id(item, field));
  for (let i = 1; i < names.length; i++) {
    if (order(names[i - 1], names[i]) >= 0) {
      throw new RangeError(field + " must be distinct and ordered");
    }
  }
  return names;
}

function parseGroup(raw: unknown): Group {
  const row = exact(raw, ["id", "site", "lot", "fragments", "edges", "maxResidual", "confidenceOffices"],
    "receipt group");
  const site = id(row.site, "group site");
  const lot = id(row.lot, "group lot");
  const fragments = parseOrderIds(row.fragments, 256, "group fragments");
  if (typeof row.id !== "string" || !scopePattern.test(row.id) || fragments.length < 2
      || row.id !== site + "/" + lot + "/" + fragments[0]) {
    throw new RangeError("invalid exhibit identity");
  }
  const edges = parseOrderIds(row.edges, 255, "proposal identities");
  if (edges.length !== fragments.length - 1) {
    throw new RangeError("invalid exhibit edge count");
  }
  return {
    id: row.id,
    site, lot, fragments, edges,
    maxResidual: natural(row.maxResidual, "maximum residual", 100_000),
    confidenceOffices: parseOrderIds(row.confidenceOffices, 50, "confidence offices"),
  };
}

function readEvidence(raw: unknown, sources: Map<string, Stamp>, cutoff: number): Evidence {
  const row = exact(raw, ["channel", "office", "start", "end", "proof", "received"], "original range");
  const channel = id(row.channel, "source");
  const office = id(row.office, "office");
  const source = sources.get(channel);
  if (!source || source.office !== office) {
    throw new RangeError("evidence has no matching authorized channel");
  }
  const start = natural(row.start, "start", source.size);
  const end = natural(row.end, "end", source.size);
  if (end <= start) {
    throw new RangeError("evidence range is empty");
  }
  return {
    channel, office, start, end,
    proof: sha(row.proof, "frame digest"),
    received: natural(row.received, "received", cutoff),
  };
}

export function readReceipt(raw: unknown): Receipt {
  const row = exact(raw, ["version", "cutoff", "policy", "sources", "exhibits", "checksum"], "receipt");
  if (row.version !== 1) {
    throw new RangeError("unsupported receipt version");
  }
  const cutoff = natural(row.cutoff, "receipt cutoff");
  const sources = list(row.sources, 50, readSource);
  const sourceIndex = unique(sources, entry => entry.channel, "receipt source");
  for (let i = 1; i < sources.length; i++) {
    if (order(sources[i - 1].channel, sources[i].channel) >= 0) {
      throw new RangeError("receipt sources are not ordered");
    }
  }
  const exhibits = list(row.exhibits, 6000, value => {
    const item = exact(value, ["group", "evidence"], "exhibit");
    const group = parseGroup(item.group);
    const evidence = list(item.evidence, 30_000, ref => readEvidence(ref, sourceIndex, cutoff));
    if (!evidence.length || evidence.some((ref, i) => i > 0 && byRef(evidence[i - 1], ref) >= 0)) {
      throw new Error("evidence must be complete, distinct and ordered");
    }
    return { group, evidence };
  });
  unique(exhibits, exhibit => exhibit.group.id, "exhibit");
  if (exhibits.length === 0) {
    throw new Error("empty exhibit receipt");
  }
  const body: ReceiptBody = { version: 1, cutoff, policy: sha(row.policy, "policy digest"), sources, exhibits };
  const checksum = sha(row.checksum, "receipt checksum");
  if (bodyDigest(body) !== checksum) {
    throw new Error("receipt checksum did not match");
  }
  return { ...body, checksum };
}

export type ReceiptStatus =
  | { valid: true }
  | { valid: false; reason: "bad-receipt" | "different-policy" | "different-sources" | "exhibits-changed" };

export function verifyReceipt(archive: Archive, rawPolicy: StudyPolicy, input: unknown): ReceiptStatus {
  let receipt: Receipt;
  try {
    receipt = readReceipt(input);
  } catch {
    return { valid: false, reason: "bad-receipt" };
  }
  const policy = parsePolicy(rawPolicy);
  if (digest(canonical(policy)) !== receipt.policy) {
    return { valid: false, reason: "different-policy" };
  }
  if (canonical([...archive.stamps].sort((a, b) => order(a.channel, b.channel))) !== canonical(receipt.sources)) {
    return { valid: false, reason: "different-sources" };
  }
  const report = assess(archive, policy, receipt.cutoff);
  const accepted = new Map(report.accepted.map(item => [item.pair, item]));
  const exhibits = report.groups.map(group => ({ group, evidence: exhibitEvidence(group, accepted) }));
  if (canonical(exhibits) !== canonical(receipt.exhibits)) {
    return { valid: false, reason: "exhibits-changed" };
  }
  return { valid: true };
}
