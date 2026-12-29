import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
function block(message) {
  console.error("ResponseOS verification incomplete. " + message +
    " Use /verify or report the blocker. Do not claim a pass.");
  process.exit(2);
}

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  block("Unreadable Stop input.");
}
if (input?.stop_hook_active === true) process.exit(0);

function run(bin, args, timeout) {
  return spawnSync(bin, args, {
    cwd: root, encoding: "utf8", timeout, windowsHide: true,
    maxBuffer: 4 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]
  });
}

const top = run("git", ["rev-parse", "--show-toplevel"], 5000);
if (top.status !== 0 || realpathSync.native(top.stdout.trim()) !== realpathSync.native(root))
  block("Cannot confirm the repository root.");

const status = run("git", ["--no-optional-locks", "status", "--porcelain=v1",
  "--untracked-files=all", "-z"], 10000);
if (status.status !== 0) block("Git status unavailable.");
// -z entries are "XY path"; a rename or copy (X or Y is R/C) is followed by a bare
// entry holding the old path, which is consumed here and never read as a change.
const entries = status.stdout.split("\0");
const changed = []; // [status, path]
for (let i = 0; i < entries.length; i++) {
  const entry = entries[i];
  if (!entry) continue;
  const xy = entry.slice(0, 2);
  changed.push([xy, entry.slice(3)]);
  if (/[RC]/.test(xy)) i++;
}
const relevant = /(?:\.[cm]?[jt]sx?$|\.prisma$|(?:^|\/)(?:package(?:-lock)?|tsconfig[^/]*)\.json$|^infra\/|^scripts\/config\/|(?:^|\/)\.env(?:\.|$))/i;
if (!changed.some(([, p]) => relevant.test(p))) process.exit(0);
// Deletions still trigger typecheck (they can break imports) but are not lint targets.
const lintTargets = changed
  .filter(([xy, p]) => !xy.includes("D") && /\.[cm]?[jt]sx?$/i.test(p))
  .map(([, p]) => p);

// Fixed local entry points mirror the current npm scripts. No shell or npx.
for (const [name, entry, flags] of [
  ["typecheck", "typescript/bin/tsc", ["--noEmit", "--incremental", "false"]],
  // shortcut: lints changed files only, so an eslint.config change is not checked repo-wide; run npm run -s lint for that
  ["lint", "eslint/bin/eslint.js", lintTargets]
]) {
  if (name === "lint" && !lintTargets.length) continue;
  const result = run(process.execPath, [resolve(root, "node_modules", entry), ...flags], 120000);
  if (result.error || result.status !== 0)
    block(name + " failed, timed out or could not start. Run npm run -s " + name +
      " locally for diagnostics.\n" + ((result.stdout ?? "") + (result.stderr ?? "")).slice(-3000));
}
