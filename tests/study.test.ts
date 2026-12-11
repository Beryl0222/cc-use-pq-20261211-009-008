import assert from "node:assert/strict";
import test from "node:test";
import { frame } from "../src/frames.js";
import { intake } from "../src/intake.js";
import { buildCatalog, describeFragment } from "../src/catalog/history.js";
import { assess, difference, lookUpFragment } from "../src/study/assessment.js";
import { reviewMap } from "../src/study/review-map.js";
import { angularGap, parsePolicy } from "../src/study/rules.js";
import { dossier } from "../src/report/casebook.js";
import { base, confirmed, fragment, layer, material, policy, proposal, review, writeStudy } from "./fixtures.js";

test("a separately acquired verdict makes a compatible pair usable only after the cutoff reaches it", async () => {
  const src = await writeStudy(confirmed());
  try {
    const archive = await intake(src.inventory, 2);
    const opening = assess(archive, policy, 13);
    assert.equal(opening.skippedLater, 1);
    assert.deepEqual(opening.unplaced, ["PieceA", "PieceB"]);
    assert.equal(opening.unresolved[0].reason, "independent-review-missing");
    assert.equal(opening.groups.length, 0);
    const accepted = assess(archive, policy, 15);
    assert.equal(accepted.skippedLater, 0);
    assert.equal(accepted.considered, 1);
    assert.equal(accepted.accepted.length, 1);
    assert.equal(accepted.accepted[0].residual, 4);
    assert.deepEqual(accepted.accepted[0].confirmations, ["Studio"]);
    assert.deepEqual(accepted.groups[0].fragments, ["PieceA", "PieceB"]);
    assert.equal(accepted.groups[0].id, "East/L2/PieceA");
    assert.equal(accepted.unplaced.length, 0);
    assert.equal(accepted.unresolved.length, 0);
    const delta = difference(archive, policy, 13, 15);
    assert.deepEqual(delta.changes.map(change => [change.state, change.added]), [["introduced", ["PieceA", "PieceB"]]]);
    assert.throws(() => difference(archive, policy, 15, 13), /earlier cutoff/);
  } finally {
    await src.cleanup();
  }
});

test("review coming from an office on the proposal is not independent", async () => {
  const [primary, confirming] = confirmed();
  const src = await writeStudy([primary, { ...confirming, office: primary.office }]);
  try {
    const archive = await intake(src.inventory, 7);
    const result = assess(archive, policy, 20);
    assert.equal(result.groups.length, 0);
    assert.equal(result.unresolved[0].reason, "independent-review-missing");
    assert.deepEqual(reviewMap(archive, "P1", 20).boards.map(row => [row.office, row.classification]),
      [["Team", "same-office"]]);
    assert.equal(reviewMap(archive, "Miss", 20).boards.length, 0);
    assert.deepEqual(dossier(archive, policy, 20, "Miss"), { known: false, pair: "Miss" });
  } finally {
    await src.cleanup();
  }
});

test("conflicting same-time reviewers block an exhibit until the office records a clearer verdict", async () => {
  const current = base();
  const claimed = confirmed();
  const contradiction = frame("R", review(current.pair, { verdict: "no_fit" }));
  const after = frame("R", review(current.pair, { received: 17 }));
  const src = await writeStudy([claimed[0], material("Verify", "Studio", claimed[1].bytes, contradiction, after)]);
  try {
    const archive = await intake(src.inventory, 3);
    const blocked = assess(archive, policy, 16);
    assert.equal(blocked.groups.length, 0);
    assert.equal(blocked.unresolved[0].reason, "review-conflict");
    const verification = reviewMap(archive, "P1", 16);
    assert.equal(verification.boards.length, 1);
    assert.deepEqual(verification.boards[0].verdicts, ["fit", "no_fit"]);
    assert.equal(verification.boards[0].originalRanges.length, 2);
    assert.equal(assess(archive, policy, 17).groups.length, 1);
    const resolved = reviewMap(archive, "P1", 17).boards[0];
    assert.equal(resolved.lastReceived, 17);
    assert.equal(resolved.originalRanges.length, 1);
    assert.deepEqual(resolved.verdicts, ["fit"]);
  } finally {
    await src.cleanup();
  }
});

test("an updated measurement does not carry over approvals from its previous bytes", async () => {
  const src = await writeStudy([...confirmed(), material("Amend", "Team", frame("F", fragment("PieceB", {
    received: 16, length: 105,
  })) )]);
  try {
    const archive = await intake(src.inventory, 25);
    assert.equal(assess(archive, policy, 15).groups.length, 1);
    const now = assess(archive, policy, 16);
    assert.equal(now.unresolved[0].reason, "measurement-changed");
    assert.deepEqual(now.unplaced, ["PieceA", "PieceB"]);
    const fragmentState = lookUpFragment(archive, policy, 16, "PieceB");
    assert.equal(fragmentState.sample.status, "observed");
    assert.equal(fragmentState.sample.value.length, 105);
    assert.equal(fragmentState.group, null);
    const delta = difference(archive, policy, 15, 16);
    assert.deepEqual(delta.changes[0].removed, ["PieceA", "PieceB"]);
    assert.equal(delta.changes[0].state, "removed");
  } finally {
    await src.cleanup();
  }
});

test("full provenance is preserved for equivalent sightings and disagreements are localized", async () => {
  const primary = confirmed();
  const src = await writeStudy([...primary, material("Second", "TeamTwo", frame("F", fragment("PieceA")),
    frame("F", fragment("PieceA", { received: 17, length: 98 })),
    frame("F", fragment("PieceA", { received: 17, length: 97 })))]);
  try {
    const archive = await intake(src.inventory, 32);
    let ledger = buildCatalog(archive.events, archive.stamps, 12);
    const original = describeFragment(ledger, "PieceA");
    assert.equal(original.status, "observed");
    assert.deepEqual(original.records.map(row => row.range.channel), ["Dig", "Second"]);
    assert.equal(describeFragment(ledger, "Missing").status, "absent");
    ledger = buildCatalog(archive.events, archive.stamps, 18);
    assert.equal(describeFragment(ledger, "PieceA").status, "contested");
    assert.equal(describeFragment(ledger, "PieceB").status, "observed");
    assert.equal(assess(archive, policy, 18).unresolved[0].reason, "fragment-conflict");
    assert.equal(assess(archive, policy, 15).groups.length, 1);
  } finally {
    await src.cleanup();
  }
});

test("a physical cycle cannot be exported as a single tree exhibit", async () => {
  const rows = base();
  const c = fragment("PieceC", { length: 107, curve: 1 });
  const second = proposal("P2", rows.b, c);
  const third = proposal("P3", c, rows.a);
  const first = material("Dig", "Team", frame("S", layer()), frame("F", rows.a), frame("F", rows.b),
    frame("F", c), frame("P", rows.pair), frame("P", second), frame("P", third));
  const verifier = material("Verify", "Studio", frame("R", rows.note), frame("R", review(second)),
    frame("R", review(third, { received: 17 })));
  const project = await writeStudy([first, verifier]);
  try {
    const archive = await intake(project.inventory, 9);
    const earlier = assess(archive, policy, 16);
    assert.deepEqual(earlier.groups[0].fragments, ["PieceA", "PieceB", "PieceC"]);
    assert.deepEqual(earlier.groups[0].edges, ["P1", "P2"]);
    assert.equal(earlier.unresolved[0].reason, "independent-review-missing");
    const limited = assess(archive, { ...policy, maxGroupSize: 2 }, 16);
    assert.equal(limited.groups.length, 0);
    assert.equal(limited.suspended[0].reason, "too-many-fragments");
    const full = assess(archive, policy, 17);
    assert.equal(full.groups.length, 0);
    assert.deepEqual(full.suspended[0].proposals, ["P1", "P2", "P3"]);
    assert.equal(full.suspended[0].reason, "ambiguous-cycle");
    assert.equal(full.unresolved.length, 0);
  } finally {
    await project.cleanup();
  }
});

test("distinct proposals for the same physical join must be reconciled before grouping", async () => {
  const original = base();
  const rival = proposal("P2", original.b, original.a, { residual: 0 });
  const [main, comments] = confirmed();
  const src = await writeStudy([
    material(main.channel, main.office, main.bytes, frame("P", rival)),
    material(comments.channel, comments.office, comments.bytes, frame("R", review(rival)),
    ),
  ]);
  try {
    const archive = await intake(src.inventory, 17);
    const result = assess(archive, policy, 20);
    assert.equal(result.accepted.length, 2);
    assert.equal(result.suspended[0].reason, "contested-edge");
    assert.equal(result.groups.length, 0);
    assert.equal(result.unresolved.length, 0);
    assert.deepEqual(result.unplaced, ["PieceA", "PieceB"]);
    assert.throws(() => assess(archive, { ...policy, maxProposals: 1 }, 20), /proposal count/);
    assert.equal(dossier(archive, policy, 20, "P2").known, true);
  } finally {
    await src.cleanup();
  }
});

test("station rules check amount, circular angle and real lot membership", async () => {
  const src = await writeStudy(confirmed());
  try {
    const archive = await intake(src.inventory, 1);
    const permits = policy.sites[0];
    assert.equal(angularGap(3598, 2), 4);
    assert.equal(angularGap(3600, 0), 0);
    for (const limits of [{ maxDifference: 3 }, { maxAngleDifference: 3 }, { maxResidual: 3 }]) {
      const result = assess(archive, { ...policy, sites: [{ ...permits, ...limits }] }, 20);
      assert.equal(result.unresolved[0].reason, "fit-outside-tolerance");
    }
    const wrong = assess(archive, { ...policy, sites: [{ ...permits, permittedLots: ["L1"] }] }, 20);
    assert.equal(wrong.unresolved[0].reason, "outside-study");
    const witnesses = assess(archive, { ...policy, sites: [{ ...permits, independentOffices: 2 }] }, 20);
    assert.equal(witnesses.unresolved[0].reason, "independent-review-missing");
    assert.throws(() => parsePolicy({ ...policy, sites: [permits, permits] }), /duplicate site/);
    assert.throws(() => parsePolicy({ ...policy, maxGroupSize: 1 }), /at least two/);
    assert.throws(() => parsePolicy({ ...policy, sites: [] }), /missing site/);
  } finally {
    await src.cleanup();
  }
});

test("a competing lot declaration invalidates only fits relying on that location", async () => {
  const [primary, confirming] = confirmed();
  const third = fragment("PieceC", { layer: "LevelZ" });
  const fourth = fragment("PieceD", { layer: "LevelZ" });
  const edge = proposal("P3", third, fourth);
  const conflict = material("New", "TeamTwo", frame("S", layer({ lot: "Else" })),
    frame("S", layer({ layer: "LevelZ" })), frame("F", third), frame("F", fourth), frame("P", edge));
  const received = material("Extra", "Studio", frame("R", review(edge)));
  const src = await writeStudy([primary, conflict, confirming, received]);
  try {
    const archive = await intake(src.inventory, 31);
    const result = assess(archive, policy, 20);
    assert.equal(result.groups.length, 1);
    assert.deepEqual(result.groups[0].fragments, ["PieceC", "PieceD"]);
    assert.deepEqual(result.unplaced, ["PieceA", "PieceB"]);
    assert.equal(result.unresolved[0].pair, "P1");
    assert.equal(result.unresolved[0].reason, "layer-conflict");
    assert.equal(result.unresolved[0].evidence.filter(item => item.received === 10).length, 4);
    const info = lookUpFragment(archive, policy, 20, "PieceA");
    assert.equal(info.place?.status, "contested");
    assert.equal(info.group, null);
    assert.deepEqual(info.proposed, []);
  } finally {
    await src.cleanup();
  }
});

test("later duplicate reviews may repeat a valid verdict without counting as extra offices", async () => {
  const [wire, comments] = confirmed();
  const original = base();
  const early = review(original.pair, { received: 11 });
  const late = review(original.pair, { received: 19 });
  const input = await writeStudy([wire, material(comments.channel, comments.office, frame("R", early),
    comments.bytes, frame("R", late), frame("R", late))]);
  try {
    const archive = await intake(input.inventory, 6);
    const map = reviewMap(archive, "P1", 20);
    assert.deepEqual(map.boards.map(item => item.classification), ["independent", "premature"]);
    assert.equal(map.boards[0].lastReceived, 19);
    assert.equal(map.boards[0].originalRanges.length, 2);
    assert.equal(assess(archive, policy, 20).groups[0].confidenceOffices.length, 1);
    const gates = { ...policy, sites: [{ ...policy.sites[0], independentOffices: 2 }] };
    assert.equal(assess(archive, gates, 20).unresolved[0].reason, "independent-review-missing");
  } finally {
    await input.cleanup();
  }
});
