import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HELPER = resolve(import.meta.dirname, "..", "bin", "pr-review.mjs");
let root;
let workspace;
let azLog;
let head;

const FAKE_AZ = `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_AZ_LOG, JSON.stringify(args) + "\\n");
const has = (...words) => words.every((w) => args.includes(w));
if (has("account", "show")) { console.log("Me@Example.com"); process.exit(0); }
if (has("repos", "pr", "show")) {
  console.log(JSON.stringify({
    pullRequestId: 42, title: "APP-1: demo", status: "active", isDraft: false,
    createdBy: { displayName: "Author" },
    repository: { name: "demo", id: "repo-guid", project: { name: "Proj" } },
    sourceRefName: "refs/heads/feature", targetRefName: "refs/heads/develop",
    lastMergeSourceCommit: { commitId: process.env.FAKE_HEAD },
    reviewers: [{ displayName: "Me", uniqueName: "me@example.com", vote: 0 }],
  }));
  process.exit(0);
}
if (has("devops", "invoke")) {
  const file = args[args.indexOf("--in-file") + 1];
  if (args.includes("POST")) {
    fs.appendFileSync(process.env.FAKE_AZ_LOG, "BODY " + fs.readFileSync(file, "utf8") + "\\n");
    console.log(JSON.stringify({ id: 9000 + fs.readFileSync(process.env.FAKE_AZ_LOG, "utf8").split("BODY").length }));
  } else console.log(JSON.stringify({ value: [] }));
  process.exit(0);
}
if (has("repos", "pr", "set-vote")) { console.log("{}"); process.exit(0); }
console.error("fake az: unexpected " + args.join(" "));
process.exit(2);
`;

const REVIEW = `# Code review: PR-42 · APP-1: demo
Verdict: COMMENT

## Questions for the author

### 1. \`src/app.ts:2\` Why upper case
- **Comment:** Why is this upper case now?

### 2. General: tests
- **Comment:** Where are the tests?

## Posted
(nothing yet)
`;

function git(cwd, ...args) {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function helper(...args) {
  return helperWith({}, ...args);
}

function helperWith(extra, ...args) {
  const env = {
    ...process.env,
    PATH: `${join(root, "bin")}:${process.env.PATH}`,
    PR_REVIEW_WORKSPACE: workspace,
    PR_REVIEW_CONFIG: join(root, "no-config.json"),
    ADO_ORG: "org",
    ADO_PROJECT: "Proj",
    FAKE_AZ_LOG: azLog,
    FAKE_HEAD: head,
    AZURE_CONFIG_DIR: join(root, "az"),
    ...extra,
  };
  for (const key of Object.keys(env)) if (env[key] === null) delete env[key];
  const result = spawnSync(process.execPath, [HELPER, ...args], { encoding: "utf8", env });
  return JSON.parse(result.stdout.trim().split("\n").pop());
}

before(() => {
  root = mkdtempSync(join(tmpdir(), "pr-review-test-"));
  workspace = join(root, "workspace");
  azLog = join(root, "az.log");
  writeFileSync(azLog, "");
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "az"), FAKE_AZ);
  chmodSync(join(root, "bin", "az"), 0o755);

  const origin = join(root, "origin.git");
  git(root, "init", "--bare", "-b", "develop", origin);
  const seed = join(root, "seed");
  git(root, "clone", origin, seed);
  mkdirSync(join(seed, "src"));
  writeFileSync(join(seed, "src", "app.ts"), "one\ntwo\nthree\n");
  git(seed, "add", ".");
  git(seed, "commit", "-m", "base");
  git(seed, "push", "origin", "HEAD:develop");
  git(seed, "checkout", "-b", "feature");
  writeFileSync(join(seed, "src", "app.ts"), "one\nTWO PLUS\nthree\n");
  git(seed, "commit", "-am", "change");
  git(seed, "push", "origin", "feature");
  head = git(seed, "rev-parse", "HEAD");

  mkdirSync(join(workspace, ".work", "PR-42"), { recursive: true });
  git(workspace, "clone", origin, join(workspace, "demo"));
  writeFileSync(join(workspace, ".work", "PR-42", "30-code-review.md"), REVIEW);
});

after(() => rmSync(root, { recursive: true, force: true }));

test("lists the review", () => {
  const out = helper("list");
  assert.equal(out.ok, true);
  assert.deepEqual(out.reviews.map((r) => [r.pr, r.title, r.comments, r.approvedByMe]), [[42, "APP-1: demo", 2, false]]);
});

test("loads the PR's diff and the review's comments, and writes the sidecar", () => {
  const out = helper("load", "42");
  assert.equal(out.ok, true, out.error);
  assert.equal(out.head, head);
  assert.deepEqual(out.files.map((f) => [f.path, f.add, f.del]), [["src/app.ts", 1, 1]]);
  assert.deepEqual(out.comments.map((c) => [c.id, c.path, c.line, c.approved]), [["question-1", "src/app.ts", 2, false], ["question-2", null, null, false]]);
  assert.deepEqual(out.warnings, []);
  assert.ok(existsSync(join(workspace, ".work", "PR-42", "30-code-review.comments.json")));
});

test("posts only approved comments, anchored to the line, and records them", () => {
  const loaded = helper("load", "42", "--no-fetch");
  const edited = loaded.comments.map((c) => (c.id === "question-1" ? { ...c, text: "Why upper case?", approved: true } : c));
  const mine = { id: "u-1", origin: "user", path: "src/app.ts", line: 1, side: "left", text: "Old line note", approved: false };
  assert.equal(helper("save", "42", JSON.stringify([...edited, mine])).ok, true);

  writeFileSync(azLog, "");
  const out = helper("post", "42");
  assert.equal(out.ok, true, out.error);
  assert.deepEqual(out.posted.map((p) => p.id), ["question-1"]);
  const bodies = readFileSync(azLog, "utf8").split("\n").filter((l) => l.startsWith("BODY ")).map((l) => JSON.parse(l.slice(5)));
  assert.deepEqual(bodies, [{
    comments: [{ parentCommentId: 0, content: "Why upper case?", commentType: 1 }],
    status: 1,
    threadContext: { filePath: "/src/app.ts", rightFileStart: { line: 2, offset: 1 }, rightFileEnd: { line: 2, offset: 9 } },
  }]);

  const review = readFileSync(join(workspace, ".work", "PR-42", "30-code-review.md"), "utf8");
  assert.match(review, /## Posted\nPosted 1 comment on \d{4}-\d{2}-\d{2} from the Herdr review panel:\n- Thread \d+: `\/src\/app.ts:2` \(Why upper case\)\n$/);

  const again = helper("load", "42", "--no-fetch");
  const posted = again.comments.find((c) => c.id === "question-1");
  assert.ok(posted.posted.threadId);
  assert.equal(again.comments.find((c) => c.id === "u-1").text, "Old line note");
  assert.equal(helper("post", "42").posted.length, 0);
});

test("refuses to post when the PR has moved on since the load", () => {
  helper("save", "42", JSON.stringify(helper("load", "42", "--no-fetch").comments.map((c) => (c.id === "question-2" ? { ...c, approved: true } : c))));
  const saved = head;
  head = "0123456789abcdef0123456789abcdef01234567";
  try {
    const out = helper("post", "42");
    assert.equal(out.ok, false);
    assert.match(out.error, /new commits since it was loaded/);
  } finally {
    head = saved;
  }
});

test("approves the PR and notes it in the review", () => {
  writeFileSync(azLog, "");
  const out = helper("approve", "42");
  assert.equal(out.ok, true, out.error);
  assert.ok(readFileSync(azLog, "utf8").includes('"set-vote","--id","42","--vote","approve"'));
  assert.match(readFileSync(join(workspace, ".work", "PR-42", "30-code-review.md"), "utf8"), /Approved PR 42 on .* from the Herdr review panel\.\n$/);
  assert.equal(helper("list").reviews[0].approvedByMe, true);
});

test("reports the settings it resolved", () => {
  const out = helper("config");
  assert.equal(out.ok, true, out.error);
  assert.deepEqual(out.config, { workspace, workDir: join(workspace, ".work"), prFolder: "PR-{pr}", review: "*code-review.md" });
});

test("finds a PR's review file, or says there is none yet", () => {
  assert.deepEqual(helper("find", "42"), { ok: true, review: join(workspace, ".work", "PR-42", "30-code-review.md") });
  assert.deepEqual(helper("find", "43"), { ok: true, review: null });
});

test("follows another project's folders and review file name from its config file", () => {
  const config = join(root, "other.json");
  const other = join(root, "other");
  writeFileSync(config, JSON.stringify({ workspace: other, workDir: "reviews", prFolder: "pr{pr}", review: "*review.md", org: "org", project: "Proj" }));
  mkdirSync(join(other, "reviews", "pr42"), { recursive: true });
  mkdirSync(join(other, "reviews", "notes"), { recursive: true });
  writeFileSync(join(other, "reviews", "pr42", "review.md"), REVIEW);
  git(root, "clone", "-q", join(root, "origin.git"), join(other, "demo"));
  const env = { PR_REVIEW_CONFIG: config, PR_REVIEW_WORKSPACE: null, ADO_ORG: null, ADO_PROJECT: null };

  assert.deepEqual(helperWith(env, "list").reviews.map((r) => r.pr), [42]);
  const loaded = helperWith(env, "load", "42", "--no-fetch");
  assert.equal(loaded.ok, true, loaded.error);
  assert.deepEqual(loaded.paths, { review: join(other, "reviews", "pr42", "review.md"), state: join(other, "reviews", "pr42", "review.comments.json") });
  assert.ok(existsSync(join(other, "reviews", "pr42", "review.comments.json")));
});
