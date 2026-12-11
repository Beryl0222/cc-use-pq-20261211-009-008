import assert from "node:assert/strict";
import test from "node:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dispatch } from "../src/cli.js";
import { frame } from "../src/frames.js";
import { intake } from "../src/intake.js";
import { selectExhibits } from "../src/report/casebook.js";
import { compareReceipts } from "../src/report/deltas.js";
import { inspectExhibit, summarizeReceipt } from "../src/report/inspection.js";
import { issueReceipt, readReceipt, verifyReceipt } from "../src/report/receipt.js";
import { compareStudies } from "../src/report/study-diff.js";
import { base, confirmed, layer, material, policy, review, writeStudy } from "./fixtures.js";

test("a signed exhibit is replayable from the same archive at a different chunk size", async () => {
  const project = await writeStudy(confirmed());
  try {
    const first = await intake(project.inventory, 1);
    const second = await intake(project.inventory, 65536);
    const receipt = issueReceipt(first, policy, 20);
    assert.equal(receipt.version, 1);
    assert.equal(receipt.cutoff, 20);
    assert.match(receipt.checksum, /^[0-9a-f]{64}$/);
    assert.deepEqual(receipt.sources.map(item => item.channel), ["Dig", "Verify"]);
    assert.equal(receipt.exhibits.length, 1);
    const exhibit = receipt.exhibits[0];
    assert.equal(exhibit.evidence.length, 5);
    assert.deepEqual(exhibit.group.confidenceOffices, ["Studio"]);
    const json = JSON.parse(JSON.stringify(receipt));
    assert.deepEqual(readReceipt(json), receipt);
    assert.deepEqual(verifyReceipt(second, policy, json), { valid: true });
    const found = await inspectExhibit(project.inventory, receipt, exhibit.group.id, 5);
    assert.equal(found.recordType, "R");
    assert.equal(found.source.channel, "Verify");
    assert.deepEqual(found.value, base().note);
    const summary = summarizeReceipt(receipt, "East");
    assert.equal(summary.frames, 5);
    assert.equal(summary.groups[0].proofs, 5);
    assert.deepEqual(summarizeReceipt(receipt, "Other").groups, []);
    await assert.rejects(inspectExhibit(project.inventory, receipt, exhibit.group.id, 6), /evidence number/);
  } finally {
    await project.cleanup();
  }
});

test("receipt rejects material, policy, range or schema changes for distinct reasons", async () => {
  const study = await writeStudy(confirmed());
  try {
    const archive = await intake(study.inventory, 5);
    const receipt = issueReceipt(archive, policy, 20);
    assert.deepEqual(verifyReceipt(archive, policy, { ...receipt, cutoff: 15 }),
      { valid: false, reason: "bad-receipt" });
    assert.deepEqual(verifyReceipt(archive, policy, { ...receipt, version: 2 }),
      { valid: false, reason: "bad-receipt" });
    assert.deepEqual(verifyReceipt(archive, { ...policy, maxProposals: 50 }, receipt),
      { valid: false, reason: "different-policy" });
    const original = await readFile(join(study.dir, "Verify.bin"));
    await writeFile(join(study.dir, "Verify.bin"), Buffer.concat([original, Buffer.from("X:\n")]));
    const changed = await intake(study.inventory, 7);
    assert.deepEqual(verifyReceipt(changed, policy, receipt), { valid: false, reason: "different-sources" });
    await assert.rejects(inspectExhibit(study.inventory, receipt, receipt.exhibits[0].group.id, 5), /size differs/);
    const synthetic = { ...archive, events: archive.events.filter(row => row.type !== "review") };
    assert.deepEqual(verifyReceipt(synthetic, policy, receipt), { valid: false, reason: "exhibits-changed" });
    assert.throws(() => issueReceipt(archive, policy, 14), /no confirmed exhibit/);
  } finally {
    await study.cleanup();
  }
});

test("delivery selection counts distinct real evidence across an exhibit", async () => {
  const project = await writeStudy(confirmed());
  try {
    const archive = await intake(project.inventory, 3);
    const id = "East/L2/PieceA";
    const report = selectExhibits(archive, policy, 20, [id], 5);
    assert.ok(report.deliverable);
    assert.deepEqual(report.groups.map(item => item.id), [id]);
    assert.equal(report.ranges.length, 5);
    assert.equal(report.ranges[0].start, 0);
    assert.equal(report.ranges[4].channel, "Verify");
    assert.deepEqual(selectExhibits(archive, policy, 20, [id], 4),
      { deliverable: false, reason: "ranges-exceed-budget", required: 5 });
    assert.deepEqual(selectExhibits(archive, policy, 20, [id, "East/L2/Unknown"], 10),
      { deliverable: false, reason: "unknown-exhibits", groups: ["East/L2/Unknown"] });
    assert.throws(() => selectExhibits(archive, policy, 20, [id, id], 10), /duplicate exhibit/);
    assert.throws(() => selectExhibits(archive, policy, 20, [], 10), /choose between/);
  } finally {
    await project.cleanup();
  }
});

test("revision comparison distinguishes physical input changes and decision evidence changes", async () => {
  const prior = await writeStudy(confirmed());
  const next = await writeStudy([...confirmed(), material("Later", "Other", frame("R", review(base().pair, { received: 18 })))]);
  try {
    const a = await intake(prior.inventory, 10);
    const b = await intake(next.inventory, 4);
    const old = issueReceipt(a, policy, 17);
    const current = issueReceipt(b, policy, 20);
    const delta = compareReceipts(old, current);
    assert.ok(delta.comparable);
    assert.deepEqual(delta.changes.map(row => [row.channel, row.previous]), [["Later", null]]);
    assert.deepEqual(delta.decisions[0].gone, []);
    assert.equal(delta.decisions[0].added.length, 1);
    assert.deepEqual(compareReceipts(current, old), { comparable: false, reason: "invalid-cutoffs" });
    const block = compareStudies(a, b, policy, 20);
    assert.equal(block.originals[0].scope, "source");
    assert.equal(block.assembly.changes[0].state, "changed");
    assert.deepEqual(block.holds, []);
    assert.deepEqual(block.fractures, { before: [], after: [] });
  } finally {
    await prior.cleanup();
    await next.cleanup();
  }
});

test("CLI saves and independently reopens a result without replacing an existing file", async () => {
  const study = await writeStudy([...confirmed(), material("Other", "Office", frame("S", layer({ received: 27 })))]);
  try {
    const file = join(study.dir, "display.json");
    const common = [study.inventory, study.contract, "20", "1"];
    const receipt = readReceipt(await dispatch(["save", ...common, file]));
    assert.deepEqual(readReceipt(JSON.parse(await readFile(file, "utf8"))), receipt);
    assert.deepEqual(await dispatch(["verify", study.inventory, study.contract, file, "19"]), { valid: true });
    await assert.rejects(dispatch(["save", ...common, file]), { code: "EEXIST" });
    await assert.rejects(dispatch(["assess", study.inventory, study.contract, "x", "1"]), /invalid cutoff/);
    await assert.rejects(dispatch(["assess", study.inventory, study.contract, "10", "100000"]), /chunk/);
    const group = receipt.exhibits[0].group.id;
    const raw = await dispatch(["inspect", study.inventory, file, group, "1"]);
    assert.equal((raw as { recordType: string }).recordType, "S");
    assert.throws(() => readReceipt({ ...receipt, checksum: "123" }), /checksum/);
  } finally {
    await study.cleanup();
  }
});
