import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import { fields, id, list, natural, order, positive, sha, unique } from "./values.js";
import { readJson, restricted } from "./files.js";
import { digest, Framer, type Frame, type Range } from "./frames.js";

export type Entry = ({ type: "layer"; site: string; layer: string; lot: string } |
  { type: "fragment"; fragment: string; site: string; layer: string; length: number; curve: number; color: string } |
  { type: "pair"; pair: string; a: string; b: string; aProof: string; bProof: string; residual: number } |
  { type: "review"; pair: string; pointing: string; verdict: "fit" | "no_fit" }) &
  { received: number; office: string; proof: string; range: Range };

function event(frame: Extract<Frame, { value: unknown }>, office: string): Entry {
  const common = (row: Record<string, unknown>) => ({
    office, proof: frame.payloadDigest, range: frame.range, received: natural(row.received, "received"),
  });
  if (frame.kind === "S") {
    const row = fields(frame.value, ["site","layer","lot","received"], "stratum");
    return { ...common(row), type: "layer", site: id(row.site,"site"), layer: id(row.layer,"layer"), lot: id(row.lot,"lot") };
  }
  if (frame.kind === "F") {
    const row = fields(frame.value, ["fragment","site","layer","length","curve","color","received"], "fragment");
    return { ...common(row), type: "fragment", fragment: id(row.fragment,"fragment"), site: id(row.site,"site"),
      layer: id(row.layer,"layer"), length: positive(row.length,"length", 100_000),
      curve: natural(row.curve,"curve", 3600), color: id(row.color,"color") };
  }
  if (frame.kind === "P") {
    const row = fields(frame.value, ["pair","a","b","aProof","bProof","residual","received"], "fit");
    const a = id(row.a,"fragment A");
    const b = id(row.b,"fragment B");
    if (a === b) throw new Error("a fragment cannot meet itself");
    return { ...common(row), type: "pair", a,b,pair:id(row.pair,"pair"), aProof:sha(row.aProof,"A proof"),
      bProof:sha(row.bProof,"B proof"), residual:natural(row.residual,"residual",100_000) };
  }
  const row = fields(frame.value, ["pair","pointing","verdict","received"], "review");
  if (row.verdict !== "fit" && row.verdict !== "no_fit") throw new Error("invalid review verdict");
  return { ...common(row), type:"review", pair:id(row.pair,"pair"), pointing:sha(row.pointing,"pair proof"), verdict:row.verdict };
}

async function inventory(file: string) {
  const value = fields(await readJson(file), ["sources"], "inventory");
  const sources = list(value.sources, 50, raw => {
    const row = fields(raw, ["channel","office","file"], "source");
    if (typeof row.file !== "string" || row.file.length > 300 || row.file.includes("\0")) {
      throw new Error("invalid source file");
    }
    return { channel: id(row.channel,"channel"), office: id(row.office,"office"), file: row.file };
  }).sort((a,b)=>order(a.channel,b.channel));
  unique(sources, row=>row.channel, "channel");
  return { sources, base: await realpath(dirname(file)) };
}

export type Stamp = { channel: string; office: string; size: number; proof: string };
const bytesLimit = 8 * 1024 * 1024;

export async function intake(file: string, width: number) {
  positive(width, "width", 65536);
  const { sources, base } = await inventory(file);
  const stamps: Stamp[] = [];
  const events: Entry[] = [];
  const faults: Array<{ range: Range; error: string }> = [];
  const names = new Set<string>();
  for (const source of sources) {
    const path = await restricted(base, source.file);
    if (names.has(path)) throw new Error("physical source already registered");
    names.add(path);
    const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const before = await handle.stat({ bigint: true });
      if (!before.isFile() || before.size > BigInt(bytesLimit)) throw new Error("source file exceeds bounds");
      const hash = createHash("sha256");
      const reader = new Framer(source.channel, frame => {
        if ("error" in frame) faults.push(frame);
        else {
          try { events.push(event(frame, source.office)); }
          catch (e) { faults.push({ range: frame.range, error: e instanceof Error ? e.message : "invalid event" }); }
        }
        if (events.length + faults.length > 30000) throw new Error("too many records for one study");
      });
      const buffer = Buffer.alloc(width);
      let offset = 0;
      while (offset < Number(before.size)) {
        const { bytesRead } = await handle.read(buffer,0,Math.min(width,Number(before.size)-offset),offset);
        if (!bytesRead) throw new Error("file truncated while reading");
        const part = buffer.subarray(0, bytesRead);
        offset += bytesRead;
        hash.update(part);
        reader.feed(part);
      }
      reader.finish();
      const after = await handle.stat({ bigint: true });
      if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
        throw new Error("source changed during read");
      }
      stamps.push({ channel:source.channel, office:source.office, size:offset, proof:hash.digest("hex") });
    } finally {
      await handle.close();
    }
  }
  return { stamps, events, faults };
}

export async function raw(file: string, stamp: Stamp, position: Range) {
  if (position.channel !== stamp.channel || !Number.isSafeInteger(position.start) ||
      !Number.isSafeInteger(position.end) || position.start < 0 || position.end > stamp.size ||
      position.end <= position.start) throw new Error("invalid recorded byte range");
  const { sources, base } = await inventory(file);
  const source = sources.find(row=>row.channel===stamp.channel && row.office===stamp.office);
  if (!source) throw new Error("source missing from supplied inventory");
  const handle = await open(await restricted(base,source.file), constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size !== stamp.size || stat.size > bytesLimit) throw new Error("file size differs");
    const data = await handle.readFile();
    if (data.length !== stamp.size || digest(data) !== stamp.proof) throw new Error("source proof differs");
    return data.subarray(position.start,position.end).toString("base64");
  } finally { await handle.close(); }
}
