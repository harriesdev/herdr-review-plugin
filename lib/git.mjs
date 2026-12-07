import { existsSync } from "node:fs";
import { join } from "node:path";
import { run, runOk } from "./run.mjs";
import { prDir } from "./config.mjs";

const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false"];

export function findRepo(config, pr) {
  const candidates = [join(config.workspace, pr.repo), join(prDir(config, pr.id), "repo")];
  const found = candidates.find((dir) => existsSync(join(dir, ".git")));
  if (!found) throw new Error(`No local clone of ${pr.repo}: looked in ${candidates.join(" and ")}`);
  return found;
}

const git = (repo, args, options) => runOk("git", ["-C", repo, ...READ, ...args], options);

async function hasCommit(repo, sha) {
  if (!sha) return false;
  const result = await run("git", ["-C", repo, ...READ, "cat-file", "-e", `${sha}^{commit}`]);
  return result.code === 0;
}

export async function resolveRange(repo, pr, { fetch = true } = {}) {
  const warnings = [];
  if (fetch) {
    const fetched = await run("git", ["-C", repo, "fetch", "--quiet", "origin", pr.source, pr.target], { timeout: 180000 });
    if (fetched.code !== 0) {
      const pull = await run("git", ["-C", repo, "fetch", "--quiet", "origin", `+refs/pull/${pr.id}/merge:refs/remotes/origin/pr-${pr.id}`, pr.target], { timeout: 180000 });
      if (pull.code !== 0) warnings.push(`git fetch failed, showing what this clone already has: ${(fetched.stderr || pull.stderr).trim().split("\n").pop()}`);
    }
  }
  let head = pr.head;
  if (!(await hasCommit(repo, head))) {
    const fallbacks = [`origin/${pr.source}`, `origin/pr-${pr.id}^2`];
    head = null;
    for (const ref of fallbacks) {
      const result = await run("git", ["-C", repo, ...READ, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
      if (result.code === 0) { head = result.stdout.trim(); break; }
    }
    if (!head) throw new Error(`Can't find the PR's latest commit (${pr.head ?? pr.source}) in ${repo}`);
    if (pr.head) warnings.push(`The PR's latest commit ${pr.head.slice(0, 10)} isn't in this clone; showing ${head.slice(0, 10)}`);
  }
  const base = (await git(repo, ["merge-base", `origin/${pr.target}`, head])).trim();
  return { head, base, warnings };
}

export function diff(repo, base, head) {
  return git(repo, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--find-renames", "--unified=1000000", base, head]);
}

export async function fileLines(repo, commit, path) {
  const result = await run("git", ["-C", repo, ...READ, "show", `${commit}:${path}`]);
  if (result.code !== 0) return null;
  return result.stdout.split("\n");
}
