import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { Framer, frame, digest, type Frame } from "../src/frames.js";
import { intake, raw } from "../src/intake.js";
import { inventoryHealth, sourceTimeline } from "../src/catalog/audit.js";
import { confirmed, layer, material, writeStudy } from "./fixtures.js";

function read(parts: Uint8Array[]): Frame[] {
  const got: Frame[] = [];
  const reader = new Framer("Dig", data => got.push(data));
  for (const part of parts) {
    reader.feed(part);
  }
  reader.finish();
  return got;
}

test("every split of multibyte payloads and frame boundaries preserves exact physical ranges", () => {
  const first = frame("S", { story: "碎片\n二号", ordinal: 3 });
  const second = frame("F", { symbol: "🔎", ordinal: 4 });
  const input = Buffer.concat([first, second]);
  const expected = [
    { kind: "S", value: { story: "碎片\n二号", ordinal: 3 },
      range: { channel: "Dig", start: 0, end: first.length },
      payloadDigest: digest(JSON.stringify({ story: "碎片\n二号", ordinal: 3 })) },
    { kind: "F", value: { symbol: "🔎", ordinal: 4 },
      range: { channel: "Dig", start: first.length, end: input.length },
      payloadDigest: digest(JSON.stringify({ symbol: "🔎", ordinal: 4 })) },
  ];
  assert.deepEqual(read([input]), expected);
  for (let at = 0; at <= input.length; at++) {
    assert.deepEqual(read([input.subarray(0, at), Buffer.alloc(0), input.subarray(at)]), expected);
  }
  assert.deepEqual(read(Array.from(input, byte => Uint8Array.of(byte))), expected);
});

test("an incomplete final record changes only its own end offset and reason", () => {
  const head = frame("S", layer());
  const finish = frame("F", { utf8: "补" });
  for (let end = 1; end < finish.length; end++) {
    const truncated = finish.subarray(0, end);
    const got = read([head.subarray(0, 2), head.subarray(2), truncated]);
    assert.equal(got.length, 2);
    assert.deepEqual(got[0], read([head])[0]);
    assert.deepEqual(got[1], {
      error: "unfinished",
      range: { channel: "Dig", start: head.length, end: head.length + end },
    });
  }
});

test("bad record length or JSON keeps an independent following line available", () => {
  const invalidLines = [
    { content: "X:2:{}\n", error: "kind" },
    { content: "S;2:{}\n", error: "header" },
    { content: "S:0:\n", error: "length" },
    { content: "S:02:{}\n", error: "length" },
    { content: "S:1:!\n", error: "json" },
    { content: "S:2:{}x\n", error: "terminator" },
  ];
  const next = frame("R", { accepted: true });
  for (const { content, error } of invalidLines) {
    const bad = Buffer.from(content);
    const all = Buffer.concat([bad, next]);
    const got = read([all.subarray(0, 4), all.subarray(4)]);
    assert.equal(got.length, 2);
    assert.deepEqual(got[0], { error, range: { channel: "Dig", start: 0, end: bad.length } });
    assert.equal(got[1].range.start, bad.length);
    assert.equal(got[1].range.end, all.length);
    assert.ok("kind" in got[1]);
    assert.equal(got[1].kind, "R");
  }
});

test("over-limit valid length never emits body text and still records following frames", () => {
  const prefix = Buffer.from("S:32769:");
  const payload = Buffer.alloc(32769, 0x78);
  const boundary = Buffer.from("\n");
  const next = frame("S", layer());
  const got = read([prefix, payload.subarray(0, 200), payload.subarray(200), boundary, next]);
  const start = prefix.length + payload.length + boundary.length;
  assert.deepEqual(got[0], { error: "oversize", range: { channel: "Dig", start: 0, end: start } });
  assert.equal(got[1].range.start, start);
  assert.equal(got[1].range.end, start + next.length);
  assert.throws(() => frame("S", "q".repeat(40000)), /payload too large/);
});

test("invalid UTF-8 cannot be accepted as a normalized valid frame", () => {
  const record = Buffer.from([70, 58, 51, 58, 34, 0xff, 34, 10]);
  const got = read([record.subarray(0, 5), record.subarray(5)]);
  assert.deepEqual(got, [{ error: "json", range: { channel: "Dig", start: 0, end: record.length } }]);
  const frames: Frame[] = [];
  const reader = new Framer("Dig", value => frames.push(value));
  reader.finish();
  reader.finish();
  assert.equal(frames.length, 0);
  assert.throws(() => reader.feed(record), /already closed/);
});

test("intake is invariant to width and retains semantic rejections with physical spans", async () => {
  const [original, verifier] = confirmed();
  const defective = frame("F", { fragment: "Partial", received: 3 });
  const packet = material(original.channel, original.office, original.bytes, defective, frame("S", layer({ received: 21 })));
  const project = await writeStudy([verifier, packet]);
  try {
    const first = await intake(project.inventory, 1);
    for (const width of [2, 3, 29, 97, 65536]) {
      assert.deepEqual(await intake(project.inventory, width), first);
    }
    assert.equal(first.events.length, 6);
    const fault = first.faults[0];
    assert.match(fault.error, /site/);
    assert.equal(fault.range.channel, "Dig");
    assert.equal(fault.range.start, original.bytes.length);
    assert.equal(fault.range.end, original.bytes.length + defective.length);
    assert.deepEqual(first.stamps.map(stamp => stamp.channel), ["Dig", "Verify"]);
    assert.equal(first.stamps[0].proof, digest(packet.bytes));
    const wrongRaw = await raw(project.inventory, first.stamps[0], fault.range);
    assert.ok(Buffer.from(wrongRaw, "base64").equals(defective));
    const health = inventoryHealth(first, 15);
    assert.deepEqual(health[0].visible, { layer: 1, fragment: 2, pair: 1, review: 0 });
    assert.equal(health[0].late, 1);
    assert.equal(health[0].firstIssue, original.bytes.length);
    assert.equal(health[1].visible.review, 1);
    const timeline = sourceTimeline(first, "Dig", 11, 12);
    assert.ok(timeline.available);
    assert.deepEqual(timeline.events.map(row => row.type), ["fragment", "fragment", "pair"]);
    assert.equal(timeline.issues.length, 1);
  } finally {
    await project.cleanup();
  }
});

test("duplicate channels and reused files cannot create independent observations", async () => {
  const project = await writeStudy(confirmed());
  try {
    const inventory = [{ channel: "Dig", office: "One", file: "Dig.bin" }];
    await writeFile(project.inventory, JSON.stringify({ sources: [...inventory, ...inventory] }));
    await assert.rejects(intake(project.inventory, 2), /duplicate channel/);
    await writeFile(project.inventory, JSON.stringify({ sources: [
      ...inventory, { channel: "Dig2", office: "Two", file: "Dig.bin" },
    ] }));
    await assert.rejects(intake(project.inventory, 2), /physical source already registered/);
    await writeFile(project.inventory, JSON.stringify({ sources: [{ ...inventory[0], file: join(project.dir, "Dig.bin") }] }));
    await assert.rejects(intake(project.inventory, 2), /must be relative/);
    await assert.rejects(intake(project.inventory, 0), /positive/);
  } finally {
    await project.cleanup();
  }
});
