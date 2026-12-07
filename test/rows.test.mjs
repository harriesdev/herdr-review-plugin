import { test } from "node:test";
import assert from "node:assert/strict";
import { unifiedRows, splitRows, rowIndex, layoutItems, clickTarget, commentSpan, wrappedLines, firstChange, changeMarks } from "../mod/rows.js";

const LINES = ["@@ -1,4 +1,4 @@", " one", "-two", "-three", "+TWO", " four", "+five"];

test("numbers unified rows on both sides", () => {
  assert.deepEqual(unifiedRows(LINES), [
    { kind: "@", text: "@@ -1,4 +1,4 @@" },
    { kind: " ", left: 1, right: 1, text: "one" },
    { kind: "-", left: 2, text: "two" },
    { kind: "-", left: 3, text: "three" },
    { kind: "+", right: 2, text: "TWO" },
    { kind: " ", left: 4, right: 3, text: "four" },
    { kind: "+", right: 4, text: "five" },
  ]);
});

test("pairs removed and added lines side by side", () => {
  const rows = splitRows(LINES);
  assert.deepEqual(rows.map((r) => [r.kind, r.left ?? null, r.leftText, r.right ?? null, r.rightText]), [
    ["@", null, undefined, null, undefined],
    [" ", 1, "one", 1, "one"],
    ["~", 2, "two", 2, "TWO"],
    ["~", 3, "three", null, null],
    [" ", 4, "four", 3, "four"],
    ["~", null, null, 4, "five"],
  ]);
});

test("finds a new-file line and a removed line in either view", () => {
  for (const rows of [unifiedRows(LINES), splitRows(LINES)]) {
    assert.equal(rows[rowIndex(rows, "right", 3)].right, 3);
    assert.equal(rows[rowIndex(rows, "left", 3)].left, 3);
    assert.equal(rowIndex(rows, "right", 99), -1);
  }
});

test("puts each comment under its last line and the rest at the top", () => {
  const rows = unifiedRows(LINES);
  const comments = [
    { id: "a", path: "x.ts", line: 2, endLine: 3, side: "right" },
    { id: "b", path: "x.ts", line: 80, side: "right" },
    { id: "c", path: "y.ts", line: 1, side: "right" },
    { id: "d", path: "x.ts", line: null, side: "right" },
  ];
  const items = layoutItems(rows, comments, "x.ts", () => 50);
  assert.deepEqual(items.map((it) => it.key), ["c:b", "c:d", "r:0", "r:1", "r:2", "r:3", "r:4", "r:5", "c:a", "r:6"]);
  assert.equal(items[0].outside, true);
  assert.equal(items[1].outside, false);
});

test("a click comments on the new line, or the old one for a removed line", () => {
  const unified = unifiedRows(LINES);
  assert.deepEqual(clickTarget(unified[2], "unified"), { side: "left", line: 2 });
  assert.deepEqual(clickTarget(unified[4], "unified"), { side: "right", line: 2 });
  assert.equal(clickTarget(unified[0], "unified"), null);
  const split = splitRows(LINES);
  assert.deepEqual(clickTarget(split[3], "split"), { side: "left", line: 3 });
  assert.deepEqual(clickTarget(split[2], "split"), { side: "right", line: 2 });
});

test("describes where a comment sits", () => {
  assert.equal(commentSpan({ path: null }), "general");
  assert.equal(commentSpan({ path: "a", line: null }), "whole file");
  assert.equal(commentSpan({ path: "a", line: 3, endLine: 5 }), "lines 3–5");
  assert.equal(commentSpan({ path: "a", line: 3, side: "left" }), "old line 3");
});

test("counts wrapped lines", () => {
  assert.equal(wrappedLines("ab\n" + "x".repeat(45), 20), 4);
});

test("finds the first change or comment", () => {
  const lines = ["@@ -1,8 +1,8 @@", " a", " b", " c", " d", " e", "-f", "+F", " g"];
  for (const rows of [unifiedRows(lines), splitRows(lines)]) {
    assert.equal(firstChange(rows, layoutItems(rows, [], "x", () => 40)), 6);
  }
  const rows = unifiedRows(lines);
  const items = layoutItems(rows, [{ id: "c", path: "x", line: 2, endLine: 2, side: "right" }], "x", () => 40);
  assert.equal(items[firstChange(rows, items)].kind, "comment");
  const quiet = unifiedRows(["@@ -1,1 +1,1 @@", " a"]);
  assert.equal(firstChange(quiet, layoutItems(quiet, [], "x", () => 40)), 0);
});

test("marks where the changes and comments are, as fractions of the list's height", () => {
  const lines = ["@@ -1,6 +1,6 @@", " a", "-b", "+B", " c", " d", "+e", " f"];
  const rows = unifiedRows(lines);
  const items = layoutItems(rows, [{ id: "c", path: "x", line: 5, endLine: 5, side: "right" }], "x", () => 20);
  const sizes = items.map((it) => (it.kind === "comment" ? 20 : 10));
  assert.deepEqual(changeMarks(rows, items, sizes), [
    { kind: "del", index: 2, top: 0.2, height: 0.1 },
    { kind: "add", index: 3, top: 0.3, height: 0.1 },
    { kind: "add", index: 6, top: 0.6, height: 0.1 },
    { kind: "comment", index: 7, top: 0.7, height: 0.2 },
  ]);
  const split = splitRows(lines);
  const splitItems = layoutItems(split, [], "x", () => 20);
  assert.deepEqual(changeMarks(split, splitItems, splitItems.map(() => 10)).map((m) => [m.kind, m.index]), [["change", 2], ["add", 5]]);
  assert.deepEqual(changeMarks([], [], []), []);
});
