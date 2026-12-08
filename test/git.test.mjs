import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diff, cloneUrl, ensureRepo, orgName, resolveRange } from "../lib/git.mjs";
import { parseDiff } from "../lib/diff.mjs";

const run = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, stdio: "pipe" }).toString().trim();

function workspace() {
  const root = mkdtempSync(join(tmpdir(), "pr-review-ws-"));
  const config = { workspace: root, workDir: join(root, ".work"), prFolder: "PR-{pr}", org: "https://dev.azure.com/acme", project: "Big Project" };
  return { root, config };
}

function remoteWithBranch(root) {
  const source = join(root, "source");
  mkdirSync(source);
  run(source, "init", "-q", "-b", "develop");
  writeFileSync(join(source, "a.txt"), "one\n");
  run(source, "add", ".");
  run(source, "commit", "-q", "-m", "one");
  run(source, "switch", "-q", "-c", "feature");
  writeFileSync(join(source, "a.txt"), "two\n");
  run(source, "commit", "-q", "-am", "two");
  const head = run(source, "rev-parse", "HEAD");
  const bare = join(root, "remote.git");
  run(root, "clone", "-q", "--bare", source, bare);
  return { bare, head };
}

test("builds an SSH clone URL from a dev.azure.com or visualstudio.com organization", () => {
  assert.equal(orgName("https://dev.azure.com/acme"), "acme");
  assert.equal(orgName("https://dev.azure.com/acme/"), "acme");
  assert.equal(orgName("https://acme.visualstudio.com"), "acme");
  const config = { org: "https://dev.azure.com/acme", project: "Big Project" };
  assert.equal(cloneUrl(config, { repo: "my-repo" }), "git@ssh.dev.azure.com:v3/acme/Big%20Project/my-repo");
  assert.equal(cloneUrl(config, { repo: "my-repo", project: "Other" }), "git@ssh.dev.azure.com:v3/acme/Other/my-repo");
  assert.equal(cloneUrl(config, { repo: "my-repo", sshUrl: "git@example.com:my-repo" }), "git@example.com:my-repo");
});

test("uses the workspace clone when there is one and doesn't clone", async () => {
  const { root, config } = workspace();
  try {
    const existing = join(root, "my-repo");
    mkdirSync(existing);
    run(existing, "init", "-q");
    const result = await ensureRepo(config, { id: 7, repo: "my-repo", sshUrl: join(root, "nowhere.git") });
    assert.deepEqual(result, { repo: existing, cloned: false });
    assert.equal(existsSync(join(config.workDir, "PR-7", "repo")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("clones into the PR folder when the repo isn't in the workspace, and the PR's range resolves there", async () => {
  const { root, config } = workspace();
  try {
    const { bare, head } = remoteWithBranch(root);
    const pr = { id: 7, repo: "my-repo", sshUrl: bare, source: "feature", target: "develop", head };
    const result = await ensureRepo(config, pr);
    assert.deepEqual(result, { repo: join(config.workDir, "PR-7", "repo"), cloned: true });
    const range = await resolveRange(result.repo, pr, { fetch: false });
    assert.equal(range.head, head);
    assert.match(await diff(result.repo, range.base, range.head), /^\+two$/m);
    assert.deepEqual(await ensureRepo(config, pr), { repo: result.repo, cloned: false });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("says where it looked and why the clone failed when it can't clone", async () => {
  const { root, config } = workspace();
  try {
    await assert.rejects(
      ensureRepo(config, { id: 7, repo: "my-repo", sshUrl: join(root, "missing.git") }),
      (error) => error.message.startsWith("No local clone of my-repo (looked in ") && error.message.includes("cloning it into") && error.message.includes("failed:"),
    );
    assert.equal(existsSync(join(config.workDir, "PR-7", "repo", ".git")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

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
