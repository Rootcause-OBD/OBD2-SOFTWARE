import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { audit_entries: { seq: number; detail?: string }[]; batch_id: string }[] = [];
const replies: ((body: (typeof calls)[number]) => unknown)[] = [];

vi.mock("@/lib/api", async () => {
  const real = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...real,
    api: vi.fn(async (_path: string, opts: { body: (typeof calls)[number] }) => {
      calls.push(opts.body);
      const reply = replies.shift();
      return reply ? reply(opts.body) : { ok: true };
    }),
  };
});

import { ApiError } from "@/lib/api";
import { allocateAuditSeqs, syncBatch } from "@/lib/job-sync";

const draft = (detail: string) => ({
  at: new Date().toISOString(),
  ecu: "PCM 0x7E0",
  service: "UDS 0x14",
  tier: "A" as const,
  outcome: "allowed" as const,
  detail,
});

beforeEach(() => {
  calls.length = 0;
  replies.length = 0;
});

describe("audit seq allocation", () => {
  it("is unique and increasing even within one millisecond", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_795_000_000_000);
    const a = await allocateAuditSeqs(3);
    const b = await allocateAuditSeqs(2);
    const all = [...a, ...b];
    expect(new Set(all).size).toBe(5);
    expect([...all].sort((x, y) => x - y)).toEqual(all);
    expect(all.every(Number.isSafeInteger)).toBe(true);
    vi.restoreAllMocks();
  });

  it("orders by time: a later millisecond gets a larger seq", async () => {
    const [early] = await allocateAuditSeqs(1);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5_000);
    const [late] = await allocateAuditSeqs(1);
    expect(late).toBeGreaterThan(early);
    vi.restoreAllMocks();
  });

  it("allocates above a floor", async () => {
    const [s] = await allocateAuditSeqs(1, 9_000_000_000_000_000 - 10);
    expect(s).toBeGreaterThan(9_000_000_000_000_000 - 10);
  });
});

describe("syncBatch", () => {
  it("stamps each audit row with its own seq", async () => {
    await syncBatch("t", "s1", { audit: [draft("a"), draft("b")] });
    const sent = calls[0].audit_entries;
    expect(sent.map((r) => r.detail)).toEqual(["a", "b"]);
    expect(sent[1].seq).toBeGreaterThan(sent[0].seq);
  });

  it("re-stamps and resends when another device took the seq (409 stores nothing)", async () => {
    replies.push((body) => {
      throw new ApiError(409, "conflict", {
        message: "audit seq already holds a different record",
        seqs: [body.audit_entries[0].seq],
      });
    });
    await syncBatch("t", "s1", { audit: [draft("a"), draft("b")] });
    expect(calls).toHaveLength(2);
    const [first, second] = calls;
    const taken = first.audit_entries[0].seq;
    expect(second.audit_entries.every((r) => r.seq > Math.max(...first.audit_entries.map((x) => x.seq)))).toBe(true);
    expect(second.audit_entries.map((r) => r.seq)).not.toContain(taken);
    expect(second.batch_id).not.toBe(first.batch_id);
    expect(second.audit_entries.map((r) => r.detail)).toEqual(["a", "b"]);
  });

  it("doesn't retry other failures", async () => {
    replies.push(() => {
      throw new ApiError(409, "session sync conflict", "session sync conflict");
    });
    await expect(syncBatch("t", "s1", { audit: [draft("a")] })).rejects.toBeInstanceOf(ApiError);
    expect(calls).toHaveLength(1);
  });

  it("gives up after a few conflicts rather than looping", async () => {
    for (let i = 0; i < 10; i++) {
      replies.push((body) => {
        throw new ApiError(409, "conflict", { seqs: body.audit_entries.map((r) => r.seq) });
      });
    }
    await expect(syncBatch("t", "s1", { audit: [draft("a")] })).rejects.toBeInstanceOf(ApiError);
    expect(calls.length).toBe(4);
  });
});
