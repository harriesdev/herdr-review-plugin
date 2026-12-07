import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewPr } from "../panel/tabs.js";

test("reads the PR number from a review tab's name", () => {
  assert.equal(reviewPr("PR 10310"), 10310);
  assert.equal(reviewPr("Review PR 10309"), 10309);
  assert.equal(reviewPr(" pr #42 "), 42);
  assert.equal(reviewPr("PR-7"), 7);
});

test("leaves every other tab to the Changes view", () => {
  for (const name of ["Claude", "1", "PR reviews", "fix PR 10310 tests", "", null, undefined]) assert.equal(reviewPr(name), null);
});
