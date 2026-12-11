import assert from "node:assert/strict";
import { frame } from "../src/frames.js";
import { intake } from "../src/intake.js";
import { assess } from "../src/study/assessment.js";
import { issueReceipt, verifyReceipt } from "../src/report/receipt.js";
import { inspectExhibit } from "../src/report/inspection.js";
import { confirmed, material, policy, writeStudy } from "./fixtures.js";

const [source, review] = confirmed();
const damaged = material("Dig", "Team", source.bytes, frame("F", { fragment: "Tail" }).subarray(0, 9));
const sample = await writeStudy([damaged, review]);
try {
  const one = await intake(sample.inventory, 1);
  const bulk = await intake(sample.inventory, 65536);
  assert.deepEqual(one, bulk);
  assert.equal(one.faults[0].error, "unfinished");
  const initial = assess(one, policy, 13);
  assert.equal(initial.unresolved[0].reason, "independent-review-missing");
  const confirmed = issueReceipt(one, policy, 20);
  assert.deepEqual(confirmed.exhibits[0].group.fragments, ["PieceA", "PieceB"]);
  assert.deepEqual(verifyReceipt(bulk, policy, confirmed), { valid: true });
  const evidence = await inspectExhibit(sample.inventory, confirmed, confirmed.exhibits[0].group.id, 5);
  assert.equal(evidence.recordType, "R");
  console.log(JSON.stringify({ pendingAtFirst: initial.unresolved, exhibit: confirmed.exhibits[0].group,
    archiveDefect: one.faults, confirmed: true }));
} finally {
  await sample.cleanup();
}
