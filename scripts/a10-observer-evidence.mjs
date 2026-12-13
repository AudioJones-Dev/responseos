import fs from "node:fs";
import { pathToFileURL } from "node:url";

// Gate A A10 evidence: judges the read-only observer's visibility, its snapshots and the
// single invalid-signature request. Input is psql -At output and curl results; nothing
// here connects to a database or sends a request.

export const OBSERVED_TABLES = ["User", "Account", "WebhookEvent", "AuditLog"];
const PSQL_STATUS_LINES = new Set(["BEGIN", "COMMIT"]);

function lines(text) {
  return text.split(/\r?\n/).filter((line) => line !== "" && !PSQL_STATUS_LINES.has(line));
}

// Expected rows: "database|<name>" and, per table, "table|<name>|<exists>|<writable>|<readable>|<rls>".
export function observerVisibilityErrors(text, expectedDatabase) {
  const errors = [];
  const rows = lines(text ?? "").map((line) => line.split("|"));
  const databases = rows.filter((row) => row[0] === "database");
  if (databases.length !== 1 || databases[0].length !== 2 || databases[0][1] !== expectedDatabase) {
    errors.push("Observer session is not on the canonical staging database");
  }
  for (const table of OBSERVED_TABLES) {
    const matches = rows.filter((row) => row[0] === "table" && row[1] === table);
    if (matches.length !== 1 || matches[0].length !== 6) {
      errors.push(`${table}: visibility evidence is missing`);
      continue;
    }
    const [, , exists, writable, readable, rls] = matches[0];
    if (exists !== "t") errors.push(`${table}: not found in public`);
    if (readable !== "t") errors.push(`${table}: observer cannot SELECT it`);
    if (writable !== "f") errors.push(`${table}: observer can write it`);
    if (rls !== "f") errors.push(`${table}: row-level security could hide rows from the observer`);
  }
  const unexpected = rows.filter(
    (row) => row[0] !== "database" && !(row[0] === "table" && OBSERVED_TABLES.includes(row[1])),
  );
  if (unexpected.length > 0) errors.push("Visibility evidence has unexpected rows");
  return errors;
}

// Returns { tables: { name: { count, hash } }, marker } or null if the snapshot is incomplete.
export function parseSnapshot(text) {
  if (typeof text !== "string") return null;
  const tables = /** @type {Record<string, { count: number, hash: string }>} */ ({});
  let marker;
  for (const line of lines(text)) {
    const table = /^([A-Za-z]+)\|(\d+)\|([0-9a-f]{32})$/.exec(line);
    const markerRow = /^marker\|(\d+)$/.exec(line);
    if (table && OBSERVED_TABLES.includes(table[1]) && !(table[1] in tables)) {
      tables[table[1]] = { count: Number(table[2]), hash: table[3] };
    } else if (markerRow && marker === undefined) {
      marker = Number(markerRow[1]);
    } else {
      return null;
    }
  }
  if (marker === undefined || OBSERVED_TABLES.some((name) => !(name in tables))) return null;
  return { tables, marker };
}

export function beforeSnapshotErrors(text) {
  const snapshot = parseSnapshot(text);
  if (!snapshot) return ["Before snapshot is incomplete; nothing was sent"];
  if (snapshot.marker !== 0) return ["Test marker already present before the request; nothing was sent"];
  return [];
}

function describeObservation(label, before, text) {
  if (text === null || text === undefined) {
    return { status: "unavailable", line: `${label} snapshot: unavailable (the read failed or produced no output)` };
  }
  const after = parseSnapshot(text);
  if (!after) {
    return { status: "unavailable", line: `${label} snapshot: unavailable (incomplete or malformed output)` };
  }
  const changes = OBSERVED_TABLES.filter(
    (name) => after.tables[name].count !== before.tables[name].count || after.tables[name].hash !== before.tables[name].hash,
  ).map((name) =>
    after.tables[name].count === before.tables[name].count
      ? `${name} contents differ`
      : `${name} rows ${before.tables[name].count}->${after.tables[name].count}`,
  );
  if (after.marker !== 0) changes.push(`marker rows ${after.marker}`);
  if (changes.length > 0) {
    return { status: "changed", line: `${label} snapshot: changed (${changes.join(", ")})` };
  }
  return { status: "unchanged", line: `${label} snapshot: unchanged` };
}

function describeRequest({ curlExit, httpCode, responseBody }) {
  let errorCode = null;
  let body = "no response body";
  if (typeof responseBody === "string") {
    try {
      const code = JSON.parse(responseBody)?.error?.code;
      errorCode = typeof code === "string" ? code : null;
      body = errorCode ? `error code '${errorCode}'` : "no error code";
    } catch {
      body = "malformed response body";
    }
  }
  const transport = curlExit === 0 ? "completed" : `failed (curl exit ${curlExit})`;
  const expected = curlExit === 0 && httpCode === "401" && errorCode === "invalid_signature";
  return { expected, line: `Request (sent once, not retried): transport ${transport}, HTTP ${httpCode || "none"}, ${body}` };
}

// before: text; request: { curlExit, httpCode, responseBody|null }; immediate/delayed: text|null.
export function judgeA10({ before, request, immediate, delayed }) {
  const beforeSnapshot = parseSnapshot(before);
  if (!beforeSnapshot) {
    return { verdict: "FAIL", lines: ["Before snapshot is incomplete; the request cannot be judged"] };
  }
  const requestResult = describeRequest(request);
  const observations = [
    describeObservation("Immediate after", beforeSnapshot, immediate),
    describeObservation("Delayed (30s) after", beforeSnapshot, delayed),
  ];
  const report = [requestResult.line, ...observations.map((observation) => observation.line)];

  if (observations.some((observation) => observation.status === "changed")) {
    report.push(
      "FAIL: observed tables changed around the request (or inconclusive if a legitimate concurrent Clerk sync ran).",
    );
    return { verdict: "FAIL", lines: report };
  }
  if (observations.some((observation) => observation.status === "unavailable")) {
    report.push("INCONCLUSIVE: mutation evidence is incomplete; at least one after-snapshot is unavailable.");
    return { verdict: "INCONCLUSIVE", lines: report };
  }
  if (!requestResult.expected) {
    report.push(
      "INCONCLUSIVE: the request did not return HTTP 401 invalid_signature, although the observed tables were unchanged.",
    );
    return { verdict: "INCONCLUSIVE", lines: report };
  }
  report.push(
    "A10 PASS (scope: the four observed tables only): invalid signature rejected with HTTP 401 invalid_signature; User, Account, WebhookEvent and AuditLog unchanged immediately and after 30 seconds; no test-marker rows. This does not show that no external provider was affected.",
  );
  return { verdict: "PASS", lines: report };
}

function readIfPresent(path) {
  return fs.existsSync(path) ? fs.readFileSync(path, "utf8") : null;
}

function main() {
  const [mode, ...args] = process.argv.slice(2);
  let errors;
  if (mode === "visibility" && args.length === 2) {
    errors = observerVisibilityErrors(readIfPresent(args[0]), args[1]);
  } else if (mode === "before" && args.length === 1) {
    errors = beforeSnapshotErrors(readIfPresent(args[0]));
  } else if (mode === "judge" && args.length === 6) {
    const [beforePath, immediatePath, delayedPath, responsePath, curlExit, httpCode] = args;
    const result = judgeA10({
      before: readIfPresent(beforePath),
      request: { curlExit: Number(curlExit), httpCode, responseBody: readIfPresent(responsePath) },
      immediate: readIfPresent(immediatePath),
      delayed: readIfPresent(delayedPath),
    });
    for (const line of result.lines) console.log(line);
    if (result.verdict !== "PASS") {
      console.error(`::error::A10 ${result.verdict}; see the evidence lines above.`);
      process.exit(1);
    }
    return;
  } else {
    console.error(
      "Usage: node scripts/a10-observer-evidence.mjs visibility <observer.txt> <database> | before <before.txt> | judge <before> <after> <after-30s> <response.json> <curl-exit> <http-code>",
    );
    process.exit(1);
  }
  if (errors.length > 0) {
    console.error(["::error::A10 observer evidence check failed:", ...errors].join("\n"));
    process.exit(1);
  }
  console.log(`A10 observer evidence check passed (${mode}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
