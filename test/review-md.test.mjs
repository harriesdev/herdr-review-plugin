import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReview, appendPosted, postedEntry } from "../lib/review-md.mjs";

const REVIEW = `# Code review: PR-10308 · APP-12: fill the stage deploy vars
Verdict: COMMENT
Reviewed: shop-api develop...feature-12 @ 895f338

## Summary
Lets the deploy YAML run on stage.

## Critical issues (must fix)

### 1. \`modules/Autoscaling/autoscaling.tf:45\` Logic: scale-in threshold equals scale-out threshold
- **Current:** CPU < 80
- **Comment:**
  > **[CRITICAL]** Scale-out fires at CPU > 80.
  > \`\`\`hcl
  > threshold = 40
  > \`\`\`
  > Leave a gap.

## Major issues (should fix)
None.

## Minor issues (nice to have)

### 1. \`src/a.ts:10-14\` Naming: unclear
- **Current:** \`d\`
- **Suggested:** \`createdDate\`

## Questions for the author

### 1. \`deploy/vars/stage.yml:3\` Stage on the Dev pool
- **Comment:** Is the Dev VM pool the intended pool for stage?

### 2. General: prod half of APP-11
- **Uncertain:** maybe
- **Comment:** Will prod move to its own ticket?
- **Impact:** none

## Test coverage
### 9. \`ignored.ts:1\` Not a finding
- **Comment:** never parsed

## Posted
(nothing yet)
`;

test("reads the title and verdict", () => {
  const review = parseReview(REVIEW);
  assert.equal(review.title, "APP-12: fill the stage deploy vars");
  assert.equal(review.verdict, "COMMENT");
  assert.equal(review.postedBefore, false);
});

test("reads every finding under the severity sections only", () => {
  const ids = parseReview(REVIEW).findings.map((f) => f.id);
  assert.deepEqual(ids, ["critical-1", "minor-1", "question-1", "question-2"]);
});

test("reads a blockquoted comment with a code block", () => {
  const critical = parseReview(REVIEW).findings[0];
  assert.equal(critical.path, "modules/Autoscaling/autoscaling.tf");
  assert.equal(critical.line, 45);
  assert.equal(critical.endLine, 45);
  assert.equal(critical.drafted, true);
  assert.equal(critical.original, "**[CRITICAL]** Scale-out fires at CPU > 80.\n```hcl\nthreshold = 40\n```\nLeave a gap.");
});

test("reads a line range and falls back to the finding's body without a Comment bullet", () => {
  const minor = parseReview(REVIEW).findings[1];
  assert.equal(minor.line, 10);
  assert.equal(minor.endLine, 14);
  assert.equal(minor.drafted, false);
  assert.equal(minor.original, "- **Current:** `d`\n- **Suggested:** `createdDate`");
});

test("reads an inline comment and a general comment", () => {
  const [, , question, general] = parseReview(REVIEW).findings;
  assert.equal(question.original, "Is the Dev VM pool the intended pool for stage?");
  assert.equal(general.path, null);
  assert.equal(general.line, null);
  assert.equal(general.title, "prod half of APP-11");
  assert.equal(general.original, "Will prod move to its own ticket?");
});

test("reads a comment written as plain paragraphs under an empty Comment bullet", () => {
  const md = [
    "## Minor issues",
    "",
    "### 1. `src/sms.service.ts:26` Tests: no test",
    "- **Current:** only the strings are tested.",
    "- **Comment:**",
    "",
    "[MINOR] Nothing checks that `sendSms` logs the snapshot:",
    "",
    "```typescript",
    "- **Not:** a bullet inside the code",
    "expect(logSpy).toHaveBeenCalled();",
    "```",
    "",
    "## Questions for the author",
    "None.",
  ].join("\n");
  const [finding] = parseReview(md).findings;
  assert.equal(finding.drafted, true);
  assert.equal(finding.original, [
    "[MINOR] Nothing checks that `sendSms` logs the snapshot:",
    "",
    "```typescript",
    "- **Not:** a bullet inside the code",
    "expect(logSpy).toHaveBeenCalled();",
    "```",
  ].join("\n"));
});

test("an empty Comment bullet stops at the next bullet", () => {
  const md = "## Minor\n\n### 1. `a.ts:1` T\n- **Comment:**\n\nThe comment.\n- **Impact:** small\n";
  assert.equal(parseReview(md).findings[0].original, "The comment.");
});

test("sees that the PR was approved from the panel", () => {
  assert.equal(parseReview("# Code review: PR-7 · T\n\n## Posted\nApproved PR 7 on 2026-12-04 from the Herdr review panel.\n").approvedByMe, true);
  assert.equal(parseReview("# Code review: PR-7 · T\n\n## Posted\nNo vote cast.\n").approvedByMe, false);
  assert.equal(parseReview("# Code review: PR-7 · T\n\n## Summary\nApproved PR 7 on 2026-12-04 from the Herdr review panel.\n").approvedByMe, false);
});

test("sees an earlier Posted section", () => {
  const posted = REVIEW.replace("(nothing yet)", "- Thread 123684: `/a.yml:3` (pool)");
  assert.equal(parseReview(posted).postedBefore, true);
});

test("replaces the Posted placeholder", () => {
  const updated = appendPosted(REVIEW, "Posted 1 comment:\n- Thread 7: general");
  assert.match(updated, /## Posted\nPosted 1 comment:\n- Thread 7: general\n$/);
  assert.doesNotMatch(updated, /nothing yet/);
});

test("appends under an existing Posted list and keeps later sections", () => {
  const markdown = "# Code review: x\n\n## Posted\n- Thread 1: general\n\n## Later\ntext\n";
  const updated = appendPosted(markdown, "Approved PR 5.");
  assert.equal(updated, "# Code review: x\n\n## Posted\n- Thread 1: general\n\nApproved PR 5.\n\n## Later\ntext\n");
});

test("adds a Posted section when there is none", () => {
  assert.equal(appendPosted("# x\n", "Approved."), "# x\n\n## Posted\nApproved.\n");
});

test("writes a Posted entry with the file and line", () => {
  assert.equal(postedEntry({ path: "a/b.ts", line: 3, endLine: 5, title: "Pool" }, 42), "- Thread 42: `/a/b.ts:3-5` (Pool)");
  assert.equal(postedEntry({ path: null, title: "", text: "Hello there\nmore" }, 9), "- Thread 9: general (Hello there)");
});
