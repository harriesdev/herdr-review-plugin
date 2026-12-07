import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeState, applySave, toPost } from "../lib/state.mjs";

const finding = (id, original, extra = {}) => ({ id, origin: "agent", severity: "question", title: id, path: "a.ts", line: 1, endLine: 1, side: "right", drafted: true, original, ...extra });

test("starts every agent comment unapproved with its original text", () => {
  const state = mergeState(null, { findings: [finding("question-1", "Why?")] }, "h1", 5);
  assert.equal(state.pr, 5);
  assert.deepEqual(state.comments[0], { ...finding("question-1", "Why?"), text: "Why?", approved: false, edited: false, posted: null });
});

test("keeps the sidecar when the review hasn't changed", () => {
  const state = mergeState(null, { findings: [finding("question-1", "Why?")] }, "h1", 5);
  assert.equal(mergeState(state, { findings: [] }, "h1", 5), state);
});

test("rereads a finding the parser now reads differently, though the review hasn't changed", () => {
  const saved = applySave(mergeState(null, { findings: [finding("minor-1", "")] }, "h1", 5), [{ id: "minor-1", approved: true }]);
  const next = mergeState(saved, { findings: [finding("minor-1", "The comment.")] }, "h1", 5);
  assert.equal(next.comments[0].text, "The comment.");
  assert.equal(next.comments[0].approved, false);
});

test("keeps edits to unchanged findings and the person's own comments when the review changes", () => {
  const first = mergeState(null, { findings: [finding("question-1", "Why?"), finding("question-2", "How?")] }, "h1", 5);
  const edited = applySave(first, [
    { ...first.comments[0], text: "Why, exactly?", approved: true },
    first.comments[1],
    { id: "u1", origin: "user", path: "b.ts", line: 4, text: "Mine" },
  ]);
  const next = mergeState(edited, { findings: [finding("question-1", "Why?"), finding("question-2", "How now?")] }, "h2", 5);
  assert.equal(next.comments[0].text, "Why, exactly?");
  assert.equal(next.comments[0].approved, true);
  assert.equal(next.comments[1].text, "How now?");
  assert.equal(next.comments[2].id, "u1");
});

test("marks an edited agent comment and clears the mark when the text goes back", () => {
  const state = mergeState(null, { findings: [finding("question-1", "Why?")] }, "h1", 5);
  const edited = applySave(state, [{ id: "question-1", text: "Why not?" }]);
  assert.equal(edited.comments[0].edited, true);
  assert.equal(applySave(edited, [{ id: "question-1", text: "Why?" }]).comments[0].edited, false);
});

test("a new comment of the person's own starts approved", () => {
  const state = mergeState(null, { findings: [] }, "h1", 5);
  const saved = applySave(state, [{ id: "u1", origin: "user", path: "b.ts", line: 4, side: "left", text: "Mine" }]);
  assert.equal(saved.comments[0].approved, true);
  assert.equal(saved.comments[0].side, "left");
  assert.equal(saved.comments[0].severity, "user");
});

test("never changes or drops a posted comment", () => {
  const state = mergeState(null, { findings: [finding("question-1", "Why?")] }, "h1", 5);
  const posted = { ...state, comments: [{ ...state.comments[0], posted: { threadId: 1 } }] };
  assert.equal(applySave(posted, [{ id: "question-1", text: "changed" }]).comments[0].text, "Why?");
  assert.equal(applySave(posted, []).comments.length, 1);
});

test("refuses unknown agent comments and empty new ones", () => {
  const state = mergeState(null, { findings: [] }, "h1", 5);
  assert.throws(() => applySave(state, [{ id: "major-9", origin: "agent", text: "x" }]), /unknown comment/);
  assert.throws(() => applySave(state, [{ id: "u1", origin: "user", text: "  " }]), /needs text/);
});

test("posts approved, unposted comments with text", () => {
  const comments = [
    { id: "a", approved: true, posted: null, text: "yes" },
    { id: "b", approved: false, posted: null, text: "no" },
    { id: "c", approved: true, posted: { threadId: 1 }, text: "done" },
    { id: "d", approved: true, posted: null, text: "  " },
    { id: "e", approved: true, posted: null, stale: true, text: "old" },
  ];
  assert.deepEqual(toPost({ comments }).map((c) => c.id), ["a"]);
});
