import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { digest, frame } from "../src/frames.js";
import type { StudyPolicy } from "../src/study/rules.js";

export const policy: StudyPolicy = {
  maxGroupSize: 16,
  maxProposals: 100,
  sites: [{
    site: "East",
    permittedLots: ["L2"],
    maxDifference: 25,
    maxAngleDifference: 15,
    maxResidual: 7,
    independentOffices: 1,
  }],
};

export const layer = (extra: Record<string, unknown> = {}) =>
  ({ site: "East", layer: "LevelA", lot: "L2", received: 10, ...extra });

export const fragment = (name: string, extra: Record<string, unknown> = {}) =>
  ({ fragment: name, site: "East", layer: "LevelA", length: 100, curve: 3598, color: "gray", received: 11, ...extra });

export const proposal = (
  name: string, left: ReturnType<typeof fragment>, right: ReturnType<typeof fragment>,
  extra: Record<string, unknown> = {},
) => ({
  pair: name, a: left.fragment, b: right.fragment,
  aProof: digest(JSON.stringify(left)), bProof: digest(JSON.stringify(right)),
  residual: 4, received: 12, ...extra,
});

export const review = (item: ReturnType<typeof proposal>, extra: Record<string, unknown> = {}) =>
  ({ pair: item.pair, pointing: digest(JSON.stringify(item)), verdict: "fit", received: 15, ...extra });

export function base() {
  const a = fragment("PieceA");
  const b = fragment("PieceB", { length: 104, curve: 2 });
  const pair = proposal("P1", a, b);
  return { a, b, pair, note: review(pair) };
}

export type Material = { channel: string; office: string; bytes: Buffer };

export function material(channel: string, office: string, ...records: Buffer[]): Material {
  return { channel, office, bytes: Buffer.concat(records) };
}

export function confirmed() {
  const initial = base();
  return [
    material("Dig", "Team", frame("S", layer()), frame("F", initial.a), frame("F", initial.b), frame("P", initial.pair)),
    material("Verify", "Studio", frame("R", initial.note)),
  ];
}

export async function writeStudy(sources: Material[]) {
  const dir = await mkdtemp(join(tmpdir(), "sherd-bench-"));
  const inventory = join(dir, "inventory.json");
  const contract = join(dir, "study.json");
  await Promise.all(sources.map(({ channel, bytes }) => writeFile(join(dir, channel + ".bin"), bytes)));
  await writeFile(inventory, JSON.stringify({
    sources: sources.map(({ channel, office }) => ({ channel, office, file: channel + ".bin" })),
  }));
  await writeFile(contract, JSON.stringify(policy));
  return { dir, inventory, contract, cleanup: () => rm(dir, { recursive: true, force: true }) };
}
