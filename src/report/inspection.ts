import { Framer, type Frame } from "../frames.js";
import { raw } from "../intake.js";
import { id, positive } from "../values.js";
import { readReceipt } from "./receipt.js";

export async function inspectExhibit(
  inventory: string, input: unknown, exhibitId: string, evidenceNumber: number,
) {
  const receipt = readReceipt(input);
  const exhibit = receipt.exhibits.find(item => item.group.id === exhibitId);
  if (!exhibit) {
    throw new RangeError("exhibit absent from receipt");
  }
  const index = positive(evidenceNumber, "evidence number", exhibit.evidence.length) - 1;
  const entry = exhibit.evidence[index];
  const source = receipt.sources.find(item => item.channel === entry.channel)!;
  const original = Buffer.from(await raw(inventory, source, entry), "base64");
  let item: Frame | undefined;
  let count = 0;
  const framing = new Framer(entry.channel, frame => {
    count++;
    item = frame;
  });
  framing.feed(original);
  framing.finish();
  if (count !== 1 || item === undefined || "error" in item || item.payloadDigest !== entry.proof) {
    throw new Error("archived range does not contain the expected record");
  }
  return {
    exhibit: exhibit.group.id,
    pieceCount: exhibit.group.fragments.length,
    source: entry,
    recordType: item.kind,
    value: item.value,
  };
}

export function summarizeReceipt(input: unknown, site?: string) {
  const receipt = readReceipt(input);
  if (site !== undefined) {
    id(site, "site");
  }
  const groups = receipt.exhibits
    .filter(entry => site === undefined || entry.group.site === site);
  const channels = new Set<string>();
  let frames = 0;
  for (const exhibit of groups) {
    frames += exhibit.evidence.length;
    for (const ref of exhibit.evidence) {
      channels.add(ref.channel);
    }
  }
  return {
    checksum: receipt.checksum,
    cutoff: receipt.cutoff,
    groups: groups.map(entry => ({ id: entry.group.id, fragments: entry.group.fragments, proofs: entry.evidence.length })),
    sources: receipt.sources.filter(source => channels.has(source.channel)),
    frames,
  };
}
