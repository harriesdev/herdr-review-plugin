import { test } from "node:test";
import assert from "node:assert/strict";
import { opener } from "../mod/host.js";

const URL = "https://dev.azure.com/org/My%20Project/_git/repo/pullrequest/42?a=1&b=2";

test("opens a link with the system's own opener", () => {
  assert.deepEqual(opener("linux", URL), ["xdg-open", [URL]]);
  assert.deepEqual(opener("macos", URL), ["open", [URL]]);
  assert.deepEqual(opener("windows", URL), ["rundll32", ["url.dll,FileProtocolHandler", URL]]);
});

test("falls back to xdg-open when the platform is unknown", () => {
  assert.deepEqual(opener(undefined, URL), ["xdg-open", [URL]]);
});
