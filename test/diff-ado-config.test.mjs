import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDiff, hunkLines } from "../lib/diff.mjs";
import { threadPayload, existingLineThreads } from "../lib/ado.mjs";
import { codeHostFrom } from "../lib/config.mjs";

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 one
-two
+TWO
+three
 four
\\ No newline at end of file
diff --git a/old.txt b/new.txt
similarity index 90%
rename from old.txt
rename to new.txt
diff --git a/gone.ts b/gone.ts
deleted file mode 100644
--- a/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/img.png b/img.png
new file mode 100644
Binary files /dev/null and b/img.png differ
`;

test("splits a git diff into files with their status and counts", () => {
  const files = parseDiff(DIFF);
  assert.deepEqual(files.map((f) => [f.path, f.status, f.add, f.del, f.binary]), [
    ["src/a.ts", "M", 2, 1, false],
    ["new.txt", "R", 0, 0, false],
    ["gone.ts", "D", 0, 1, false],
    ["img.png", "A", 0, 0, true],
  ]);
  assert.equal(files[1].oldPath, "old.txt");
  assert.deepEqual(files[0].lines, ["@@ -1,3 +1,4 @@", " one", "-two", "+TWO", "+three", " four"]);
});

test("knows which lines a file's hunks cover on each side", () => {
  const covered = hunkLines(parseDiff(DIFF)[0]);
  assert.deepEqual([...covered.right], [1, 2, 3, 4]);
  assert.deepEqual([...covered.left], [1, 2, 3]);
});

test("anchors a line comment to the right side with the line's end offset", () => {
  const payload = threadPayload({ path: "src/a.ts", line: 2, endLine: 3, side: "right", text: " Why? \n" }, (side, line) => (side === "right" && line === 3 ? 5 : null));
  assert.deepEqual(payload, {
    comments: [{ parentCommentId: 0, content: "Why?", commentType: 1 }],
    status: 1,
    threadContext: { filePath: "/src/a.ts", rightFileStart: { line: 2, offset: 1 }, rightFileEnd: { line: 3, offset: 6 } },
  });
});

test("anchors a comment on a removed line to the left side", () => {
  const payload = threadPayload({ path: "src/a.ts", line: 2, side: "left", text: "x" }, () => 3);
  assert.deepEqual(payload.threadContext, { filePath: "/src/a.ts", leftFileStart: { line: 2, offset: 1 }, leftFileEnd: { line: 2, offset: 4 } });
});

test("posts a file comment without lines and a general comment without context", () => {
  assert.deepEqual(threadPayload({ path: "a.ts", line: null, text: "x" }, () => null).threadContext, { filePath: "/a.ts" });
  assert.equal(threadPayload({ path: null, text: "x" }, () => null).threadContext, undefined);
});

test("finds the person's own existing threads", () => {
  const list = [
    { id: 1, comments: [{ author: { uniqueName: "Me@X.com" }, content: "hi" }], threadContext: { filePath: "/a.ts", rightFileStart: { line: 3 } } },
    { id: 2, comments: [{ author: { uniqueName: "other@x.com" }, content: "no" }] },
    { id: 3, isDeleted: true, comments: [{ author: { uniqueName: "me@x.com" } }] },
  ];
  assert.deepEqual(existingLineThreads(list, "me@x.com"), [{ id: 1, path: "a.ts", line: 3, content: "hi" }]);
});

test("reads the Azure DevOps organization and project from CLAUDE.md", () => {
  const md = "## Software factory\n\n- Tickets: Jira\n- Code: Azure DevOps, organization acme, project \"Web - Shop\"\n";
  assert.deepEqual(codeHostFrom(md), { org: "acme", project: "Web - Shop" });
  assert.deepEqual(codeHostFrom("- Code: GitHub, owner x"), {});
});
