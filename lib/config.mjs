import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULTS, prFolderName, pickReview, sidecarName } from "../mod/paths.js";

export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return {}; }
}

function expand(path) {
  return path?.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

export function codeHostFrom(claudeMd) {
  const line = claudeMd.split("\n").find((l) => /^\s*-\s*Code:/i.test(l));
  if (!line || !/Azure DevOps/i.test(line)) return {};
  const org = /organi[sz]ation\s+"?([^",\s]+)"?/i.exec(line)?.[1];
  const project = /project\s+"([^"]+)"/i.exec(line)?.[1] ?? /project\s+([^,\s]+)/i.exec(line)?.[1];
  return { org, project };
}

function readClaudeMd(workspace) {
  for (const path of [join(workspace, ".claude", "CLAUDE.md"), join(workspace, "CLAUDE.md")]) {
    if (existsSync(path)) return readFileSync(path, "utf8");
  }
  return "";
}

export function loadConfig(env = process.env) {
  const file = readJson(expand(env.PR_REVIEW_CONFIG) ?? join(PACKAGE_ROOT, "config.json"));
  const workspace = resolve(expand(env.PR_REVIEW_WORKSPACE ?? file.workspace ?? process.cwd()));
  const host = codeHostFrom(readClaudeMd(workspace));
  const org = env.ADO_ORG ?? file.org ?? host.org;
  const project = env.ADO_PROJECT ?? file.project ?? host.project;
  const azureConfigDir = expand(env.PR_REVIEW_AZ_DIR ?? file.azureConfigDir ?? env.AZURE_CONFIG_DIR);
  return {
    workspace,
    workDir: resolve(workspace, expand(env.PR_REVIEW_WORK_DIR ?? file.workDir ?? DEFAULTS.workDir)),
    prFolder: env.PR_REVIEW_PR_FOLDER ?? file.prFolder ?? DEFAULTS.prFolder,
    review: env.PR_REVIEW_FILE ?? file.review ?? DEFAULTS.review,
    org: org ? (org.startsWith("http") ? org : `https://dev.azure.com/${org}`) : null,
    project: project ?? null,
    azureConfigDir: azureConfigDir || null,
  };
}

export function prDir(config, pr) {
  return join(config.workDir, prFolderName(config.prFolder, pr));
}

export function reviewPath(config, pr) {
  const dir = prDir(config, pr);
  let names = [];
  try { names = readdirSync(dir); } catch { return null; }
  const name = pickReview(names, config.review);
  return name ? join(dir, name) : null;
}

export function statePath(config, pr) {
  const review = reviewPath(config, pr);
  return review ? join(dirname(review), sidecarName(basename(review))) : null;
}
