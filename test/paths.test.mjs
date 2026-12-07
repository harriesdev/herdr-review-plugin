import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, prFolderName, prFromFolder, pickReview, sidecarName, globRegExp } from "../mod/paths.js";

test("defaults to .work, PR-<n> folders and any file ending in code-review.md", () => {
  assert.deepEqual(DEFAULTS, { workDir: ".work", prFolder: "PR-{pr}", review: "*code-review.md" });
});

test("names a PR's folder from the pattern and reads the number back", () => {
  assert.equal(prFolderName("PR-{pr}", 42), "PR-42");
  assert.equal(prFolderName("reviews/pr{pr}", 7), "reviews/pr7");
  assert.equal(prFromFolder("PR-{pr}", "PR-10312"), 10312);
  assert.equal(prFromFolder("PR-{pr}", "JOB-0001"), null);
  assert.equal(prFromFolder("PR-{pr}", "PR-12-old"), null);
  assert.equal(prFromFolder("pr.{pr}", "prX12"), null);
});

test("matches review files with a glob", () => {
  const glob = globRegExp("*code-review.md");
  assert.ok(glob.test("30-code-review.md"));
  assert.ok(glob.test("code-review.md"));
  assert.ok(!glob.test("30-code-review.comments.json"));
  assert.ok(!glob.test("40-security-review.md"));
  assert.ok(globRegExp("review-?.md").test("review-1.md"));
  assert.ok(!globRegExp("a.md").test("aXmd"));
});

test("picks the review file, the last by name when there are several", () => {
  assert.equal(pickReview(["30-code-review.comments.json", "30-code-review.md", "40-security-review.md"], "*code-review.md"), "30-code-review.md");
  assert.equal(pickReview(["code-review.md", "31-code-review.md"], "*code-review.md"), "code-review.md");
  assert.equal(pickReview(["10-code-review.md", "31-code-review.md"], "*code-review.md"), "31-code-review.md");
  assert.equal(pickReview(["notes.md"], "*code-review.md"), null);
});

test("keeps the comments next to the review, named after it", () => {
  assert.equal(sidecarName("30-code-review.md"), "30-code-review.comments.json");
  assert.equal(sidecarName("code-review.MD"), "code-review.comments.json");
});
