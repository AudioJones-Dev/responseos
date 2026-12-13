import { describe, expect, test } from "vitest";

import {
  beforeSnapshotErrors,
  judgeA10,
  observerVisibilityErrors,
  parseSnapshot,
} from "@/scripts/a10-observer-evidence.mjs";

const COMPLETE_VISIBILITY = [
  "database|neondb",
  "table|User|t|f|t|f",
  "table|Account|t|f|t|f",
  "table|WebhookEvent|t|f|t|f",
  "table|AuditLog|t|f|t|f",
].join("\n");

const HASH_A = "a".repeat(32);
const HASH_B = "b".repeat(32);

function snapshot({ user = `3|${HASH_A}`, marker = 0 } = {}) {
  return [
    "BEGIN",
    `User|${user}`,
    `Account|2|${HASH_A}`,
    `WebhookEvent|10|${HASH_A}`,
    `AuditLog|40|${HASH_A}`,
    `marker|${marker}`,
    "COMMIT",
    "",
  ].join("\n");
}

const REJECTED = { curlExit: 0, httpCode: "401", responseBody: JSON.stringify({ error: { code: "invalid_signature" } }) };

describe("A10 observer visibility", () => {
  test("accepts four readable, unwritable public tables without row-level security", () => {
    expect(observerVisibilityErrors(COMPLETE_VISIBILITY, "neondb")).toEqual([]);
  });

  test("rejects incomplete visibility table by table", () => {
    const replace = (from: string, to: string) => COMPLETE_VISIBILITY.replace(from, to);
    expect(observerVisibilityErrors(replace("table|User|t|f|t|f", "table|User|t|f|t|t"), "neondb")).toEqual([
      "User: row-level security could hide rows from the observer",
    ]);
    expect(observerVisibilityErrors(replace("table|Account|t|f|t|f", "table|Account|t|f|f|f"), "neondb")).toEqual([
      "Account: observer cannot SELECT it",
    ]);
    expect(observerVisibilityErrors(replace("table|AuditLog|t|f|t|f", "table|AuditLog|t|t|t|f"), "neondb")).toEqual([
      "AuditLog: observer can write it",
    ]);
    expect(observerVisibilityErrors(replace("table|WebhookEvent|t|f|t|f", "table|WebhookEvent|f|f|f|f"), "neondb")).toEqual([
      "WebhookEvent: not found in public",
      "WebhookEvent: observer cannot SELECT it",
    ]);
    expect(observerVisibilityErrors(replace("table|User|t|f|t|f\n", ""), "neondb")).toEqual([
      "User: visibility evidence is missing",
    ]);
  });

  test("rejects another database, empty output, duplicate or unexpected rows", () => {
    expect(observerVisibilityErrors(COMPLETE_VISIBILITY.replace("database|neondb", "database|otherdb"), "neondb")).toEqual([
      "Observer session is not on the canonical staging database",
    ]);
    expect(observerVisibilityErrors(null, "neondb")).toHaveLength(5);
    expect(observerVisibilityErrors(`${COMPLETE_VISIBILITY}\ntable|User|t|f|t|f`, "neondb")).toEqual([
      "User: visibility evidence is missing",
    ]);
    expect(observerVisibilityErrors(`${COMPLETE_VISIBILITY}\ntable|Lead|t|f|t|f`, "neondb")).toEqual([
      "Visibility evidence has unexpected rows",
    ]);
  });
});

describe("A10 snapshots", () => {
  test("parses complete psql output and rejects partial or malformed output", () => {
    expect(parseSnapshot(snapshot())?.tables.User).toEqual({ count: 3, hash: HASH_A });
    expect(parseSnapshot(snapshot().replace(`AuditLog|40|${HASH_A}\n`, ""))).toBeNull();
    expect(parseSnapshot(snapshot().replace("marker|0\n", ""))).toBeNull();
    expect(parseSnapshot(`${snapshot()}ERROR: canceled\n`)).toBeNull();
    expect(parseSnapshot(null)).toBeNull();
  });

  test("refuses to send when the before snapshot is incomplete or already marked", () => {
    expect(beforeSnapshotErrors(snapshot())).toEqual([]);
    expect(beforeSnapshotErrors(null)).toEqual(["Before snapshot is incomplete; nothing was sent"]);
    expect(beforeSnapshotErrors(snapshot({ marker: 1 }))).toEqual([
      "Test marker already present before the request; nothing was sent",
    ]);
  });
});

describe("A10 judgment after the single request", () => {
  test("passes only for HTTP 401 invalid_signature with both snapshots unchanged, keeping the claim bounded", () => {
    const result = judgeA10({ before: snapshot(), request: REJECTED, immediate: snapshot(), delayed: snapshot() });
    expect(result.verdict).toBe("PASS");
    expect(result.lines).toEqual([
      "Request (sent once, not retried): transport completed, HTTP 401, error code 'invalid_signature'",
      "Immediate after snapshot: unchanged",
      "Delayed (30s) after snapshot: unchanged",
      expect.stringContaining("This does not show that no external provider was affected."),
    ]);
  });

  test("still reports both observations after a transport timeout", () => {
    const result = judgeA10({
      before: snapshot(),
      request: { curlExit: 28, httpCode: "000", responseBody: null },
      immediate: snapshot(),
      delayed: snapshot(),
    });
    expect(result.verdict).toBe("INCONCLUSIVE");
    expect(result.lines).toEqual([
      "Request (sent once, not retried): transport failed (curl exit 28), HTTP 000, no response body",
      "Immediate after snapshot: unchanged",
      "Delayed (30s) after snapshot: unchanged",
      "INCONCLUSIVE: the request did not return HTTP 401 invalid_signature, although the observed tables were unchanged.",
    ]);
  });

  test("treats a malformed response or an unexpected status as inconclusive, never as a pass", () => {
    const malformed = judgeA10({
      before: snapshot(),
      request: { curlExit: 0, httpCode: "401", responseBody: "<html>gateway</html>" },
      immediate: snapshot(),
      delayed: snapshot(),
    });
    expect(malformed.verdict).toBe("INCONCLUSIVE");
    expect(malformed.lines[0]).toBe("Request (sent once, not retried): transport completed, HTTP 401, malformed response body");

    const accepted = judgeA10({
      before: snapshot(),
      request: { curlExit: 0, httpCode: "200", responseBody: "{}" },
      immediate: snapshot(),
      delayed: snapshot(),
    });
    expect(accepted.verdict).toBe("INCONCLUSIVE");
    expect(accepted.lines[0]).toBe("Request (sent once, not retried): transport completed, HTTP 200, no error code");
  });

  test("reports an unavailable after-snapshot explicitly instead of passing", () => {
    for (const [immediate, delayed, label] of [
      [null, snapshot(), "Immediate after snapshot: unavailable (the read failed or produced no output)"],
      [snapshot(), "User|3|", "Delayed (30s) after snapshot: unavailable (incomplete or malformed output)"],
    ] as const) {
      const result = judgeA10({ before: snapshot(), request: REJECTED, immediate, delayed });
      expect(result.verdict).toBe("INCONCLUSIVE");
      expect(result.lines).toContain(label);
      expect(result.lines.at(-1)).toBe("INCONCLUSIVE: mutation evidence is incomplete; at least one after-snapshot is unavailable.");
    }
  });

  test("fails when any observed table or marker changed, even if the request was rejected", () => {
    const changed = judgeA10({
      before: snapshot(),
      request: REJECTED,
      immediate: snapshot(),
      delayed: snapshot({ user: `4|${HASH_B}`, marker: 1 }),
    });
    expect(changed.verdict).toBe("FAIL");
    expect(changed.lines).toContain("Delayed (30s) after snapshot: changed (User rows 3->4, marker rows 1)");

    const rewritten = judgeA10({ before: snapshot(), request: REJECTED, immediate: snapshot({ user: `3|${HASH_B}` }), delayed: null });
    expect(rewritten.verdict).toBe("FAIL");
    expect(rewritten.lines).toContain("Immediate after snapshot: changed (User contents differ)");
    expect(rewritten.lines).toContain("Delayed (30s) after snapshot: unavailable (the read failed or produced no output)");
  });

  test("cannot judge without a complete before snapshot", () => {
    expect(judgeA10({ before: "", request: REJECTED, immediate: snapshot(), delayed: snapshot() }).verdict).toBe("FAIL");
  });
});
