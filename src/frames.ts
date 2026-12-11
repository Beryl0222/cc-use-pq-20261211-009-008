import { createHash } from "node:crypto";

export const digest = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");
const limit = 32768;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
export type Range = { channel: string; start: number; end: number };
export type Kind = "S" | "F" | "P" | "R";
export type Frame = { range: Range } & (
  { kind: Kind; value: unknown; payloadDigest: string } | { error: string }
);

/** The stream has a kind, colon, ASCII byte count, colon, payload, and LF. */
export class Framer {
  private kind: Kind | undefined;
  private phase: "kind" | "colon" | "count" | "body" | "ending" | "seek" = "kind";
  private length = 0;
  private digits = 0;
  private body = Buffer.alloc(0);
  private used = 0;
  private offset = 0;
  private start = 0;
  private problem = "";
  private closed = false;

  constructor(private readonly channel: string, private readonly consume: (frame: Frame) => void) {}

  feed(bytes: Uint8Array) {
    if (this.closed) throw new Error("channel already closed");
    for (const byte of bytes) {
      this.offset++;
      this.read(byte);
    }
  }

  private read(byte: number) {
    if (this.phase === "seek") {
      if (byte === 10) this.reject(this.problem);
      return;
    }
    if (this.phase === "kind") {
      const label = String.fromCharCode(byte);
      if (label === "S" || label === "F" || label === "P" || label === "R") {
        this.kind = label;
        this.phase = "colon";
      } else {
        this.desynchronize(byte, "kind");
      }
      return;
    }
    if (this.phase === "colon") {
      if (byte === 58) this.phase = "count";
      else this.desynchronize(byte, "header");
      return;
    }
    if (this.phase === "count") {
      if (byte >= 48 && byte <= 57 && this.digits < 5 && (this.length > 0 || byte !== 48)) {
        this.length = this.length * 10 + byte - 48;
        this.digits++;
      } else if (byte === 58 && this.digits > 0) {
        this.problem = this.length > limit ? "oversize" : "";
        if (!this.problem) this.body = Buffer.allocUnsafe(this.length);
        this.used = 0;
        this.phase = "body";
      } else {
        this.desynchronize(byte, "length");
      }
      return;
    }
    if (this.phase === "body") {
      if (!this.problem) this.body[this.used] = byte;
      this.used++;
      if (this.used === this.length) this.phase = "ending";
      return;
    }
    if (byte !== 10) {
      this.desynchronize(byte, "terminator");
      return;
    }
    if (this.problem) {
      this.reject(this.problem);
      return;
    }
    let value: unknown;
    try {
      value = JSON.parse(decoder.decode(this.body));
    } catch {
      this.reject("json");
      return;
    }
    this.consume({ kind: this.kind!, value, payloadDigest: digest(this.body), range: this.range() });
    this.reset();
  }

  private desynchronize(byte: number, problem: string) {
    if (byte === 10) this.reject(problem);
    else {
      this.phase = "seek";
      this.problem = problem;
    }
  }

  private range() {
    return { channel: this.channel, start: this.start, end: this.offset };
  }

  private reject(error: string) {
    this.consume({ range: this.range(), error });
    this.reset();
  }

  private reset() {
    this.phase = "kind";
    this.start = this.offset;
    this.kind = undefined;
    this.length = this.digits = this.used = 0;
    this.problem = "";
    this.body = Buffer.alloc(0);
  }

  finish() {
    if (this.closed) return;
    this.closed = true;
    if (this.start !== this.offset) this.reject(this.problem || "unfinished");
  }
}

export function frame(kind: Kind, data: unknown) {
  const value = JSON.stringify(data);
  if (value === undefined) throw new Error("undefined frame");
  const payload = Buffer.from(value);
  if (payload.length > limit) throw new Error("payload too large");
  return Buffer.concat([Buffer.from(kind + ":" + payload.length + ":"), payload, Buffer.from("\n")]);
}
