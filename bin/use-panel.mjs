#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { usePanel } from "../lib/layout.mjs";

const [path, title] = process.argv.slice(2);
if (!path) {
  console.error("use-panel <layout.json> [title]: point the layout's Changes block at the pr-changes mod");
  process.exit(1);
}
const layout = JSON.parse(await readFile(path, "utf8"));
await writeFile(path, `${JSON.stringify(usePanel(layout, { title }), null, 2)}\n`);
