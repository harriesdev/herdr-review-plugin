import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diff } from "../lib/git.mjs";
import { parseDiff } from "../lib/diff.mjs";

const run = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, stdio: "pipe" }).toString().trim();

test("diffs the whole file, not only the lines around each change", async () => {
  const repo = mkdtempSync(join(tmpdir(), "pr-review-git-"));
  try {
    run(repo, "init", "-q");
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
    writeFileSync(join(repo, "a.txt"), `${lines.join("\n")}\n`);
    run(repo, "add", ".");
    run(repo, "commit", "-q", "-m", "one");
    const base = run(repo, "rev-parse", "HEAD");
    lines[0] = "first";
    lines[29] = "last";
    writeFileSync(join(repo, "a.txt"), `${lines.join("\n")}\n`);
    run(repo, "commit", "-q", "-am", "two");
    const head = run(repo, "rev-parse", "HEAD");

    const [file] = parseDiff(await diff(repo, base, head));
    const body = file.lines.filter((l) => !l.startsWith("@@"));
    assert.equal(file.lines.filter((l) => l.startsWith("@@")).length, 1);
    assert.equal(body.filter((l) => l.startsWith(" ")).length, 28);
    assert.equal(body.length, 32);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
