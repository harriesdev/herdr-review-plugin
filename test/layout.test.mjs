import { test } from "node:test";
import assert from "node:assert/strict";
import { usePanel } from "../lib/layout.mjs";

const LAYOUT = {
  id: "root",
  type: "row",
  children: [
    { id: "panel-body", type: "stack", active: "files", children: [
      { id: "files", type: "block", content: { mod: "files", props: { bare: true } } },
      { id: "changes", type: "block", content: { mod: "changes", props: { bare: true } } },
    ] },
  ],
};

test("points the Changes block at the panel and keeps its props and id", () => {
  const next = usePanel(LAYOUT, { title: "Herdr with PR review" });
  assert.deepEqual(next.children[0].children[1], { id: "changes", type: "block", content: { mod: "pr-changes", props: { bare: true } } });
  assert.equal(next.children[0].children[0].content.mod, "files");
  assert.equal(next.title, "Herdr with PR review");
  assert.equal(LAYOUT.children[0].children[1].content.mod, "changes");
});

test("is safe to run twice", () => {
  assert.deepEqual(usePanel(usePanel(LAYOUT)), usePanel(LAYOUT));
});

test("refuses a layout without a Changes block", () => {
  assert.throws(() => usePanel({ id: "root", type: "row", children: [] }), /no block with id "changes"/);
});
