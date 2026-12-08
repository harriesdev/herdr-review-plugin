#!/usr/bin/env node
import { existsSync } from "node:fs";
import { readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadConfig, prDir, reviewPath, statePath } from "../lib/config.mjs";
import { prFromFolder } from "../mod/paths.js";
import { parseReview, appendPosted, postedEntry } from "../lib/review-md.mjs";
import { parseDiff } from "../lib/diff.mjs";
import { hashText, mergeState, applySave, toPost } from "../lib/state.mjs";
import * as ado from "../lib/ado.mjs";
import * as git from "../lib/git.mjs";
import { run } from "../lib/run.mjs";

const USAGE = `pr-review <command>
  list                 the reviews in the work folder, newest first
  config               the settings in use: workspace, work folder, PR folder and review file patterns
  find <pr>            the path of the PR's review file, or null when there is none yet
  load <pr> [--no-fetch]  the PR, its diff and the review's comments (creates the sidecar)
  save <pr> <json>     replace the comments in the sidecar with a JSON list
  post <pr>            post the approved comments that aren't posted yet
  approve <pr>         vote Approve on the PR
  open <pr>            open the review in a new Herdr tab
Every command prints one JSON object: {"ok": true, ...} or {"ok": false, "error": "..."}.`;

async function readJson(path) {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return null; }
}

async function writeAtomic(path, text) {
  const temp = `${path}.tmp-${process.pid}`;
  await writeFile(temp, text);
  await rename(temp, path);
}

function prNumber(value) {
  const n = Number(String(value ?? "").replace(/^PR-?/i, ""));
  if (!Number.isInteger(n) || n <= 0) throw new Error(`Not a pull request number: ${value ?? "(none)"}`);
  return n;
}

async function readReview(config, pr) {
  const path = reviewPath(config, pr);
  if (!path) throw new Error(`No review for PR ${pr}: nothing matching ${config.review} in ${prDir(config, pr)}`);
  const markdown = await readFile(path, "utf8");
  return { path, markdown, review: parseReview(markdown), hash: hashText(markdown) };
}

async function currentState(config, pr) {
  const { review, hash } = await readReview(config, pr);
  const path = statePath(config, pr);
  const existing = await readJson(path);
  const state = mergeState(existing, review, hash, pr);
  if (state !== existing) await writeAtomic(path, `${JSON.stringify(state, null, 2)}\n`);
  return { state, review, path };
}

async function list(config) {
  if (!existsSync(config.workDir)) return { reviews: [] };
  const prs = (await readdir(config.workDir)).map((name) => prFromFolder(config.prFolder, name)).filter((pr) => pr !== null);
  const reviews = [];
  for (const pr of prs) {
    const path = reviewPath(config, pr);
    if (!path) continue;
    const [info, markdown, state] = await Promise.all([stat(path), readFile(path, "utf8"), readJson(statePath(config, pr))]);
    const review = parseReview(markdown);
    const comments = state?.comments ?? review.findings;
    reviews.push({
      pr,
      title: review.title,
      verdict: review.verdict,
      modified: info.mtimeMs,
      comments: comments.length,
      approved: comments.filter((c) => c.approved && !c.posted).length,
      posted: comments.filter((c) => c.posted).length,
      postedBefore: review.postedBefore,
      approvedByMe: typeof state?.myVote === "number" ? state.myVote === 10 : review.approvedByMe,
    });
  }
  reviews.sort((a, b) => b.modified - a.modified);
  return { reviews: reviews.slice(0, 100) };
}

async function load(config, pr, { fetch }) {
  ado.requireHost(config);
  const { state, review } = await currentState(config, pr);
  const info = await ado.pullRequest(config, pr);
  const { repo, cloned } = await git.ensureRepo(config, info);
  const range = await git.resolveRange(repo, info, { fetch });
  const files = parseDiff(await git.diff(repo, range.base, range.head));
  const warnings = [...(cloned ? [`${info.repo} isn't cloned in the workspace, so it was cloned into ${repo}`] : []), ...range.warnings];
  let mine = [];
  let myName = null;
  try {
    myName = await ado.me(config);
    mine = ado.existingLineThreads(await ado.threads(config, info), myName);
  } catch (error) {
    warnings.push(`Couldn't read the PR's existing comments: ${error.message}`);
  }
  const myVote = info.reviewers.find((r) => r.uniqueName === myName)?.vote ?? 0;
  const next = { ...state, repoDir: repo, base: range.base, head: range.head, prHead: info.head, repoId: info.repoId, project: info.project, myVote };
  await writeAtomic(statePath(config, pr), `${JSON.stringify(next, null, 2)}\n`);
  if (info.head && range.head !== info.head) warnings.push("The diff isn't at the PR's latest commit, so posting is off until a reload finds it");
  return {
    pr: { ...info, myVote },
    review: { title: review.title, verdict: review.verdict, postedBefore: review.postedBefore },
    base: range.base,
    head: range.head,
    files,
    comments: next.comments,
    existing: mine,
    warnings,
    paths: { review: reviewPath(config, pr), state: statePath(config, pr) },
  };
}

async function save(config, pr, json) {
  let incoming;
  try { incoming = JSON.parse(json); } catch { throw new Error("save expects a JSON list of comments"); }
  const { state, path } = await currentState(config, pr);
  const next = applySave(state, Array.isArray(incoming) ? incoming : incoming?.comments);
  await writeAtomic(path, `${JSON.stringify(next, null, 2)}\n`);
  return { comments: next.comments };
}

async function post(config, pr) {
  ado.requireHost(config);
  const { state, path } = await currentState(config, pr);
  const pending = toPost(state);
  if (!pending.length) return { posted: [], failed: [], comments: state.comments };
  if (!state.repoDir || !state.head) throw new Error("Load the PR before posting");
  const info = await ado.pullRequest(config, pr);
  if (info.head && state.head !== info.head) {
    throw new Error(`PR ${pr} has new commits since it was loaded (${state.head.slice(0, 10)} → ${info.head.slice(0, 10)}). Reload it and check the comments' lines before posting`);
  }
  const cache = new Map();
  const lines = async (side, path) => {
    const commit = side === "left" ? state.base : state.head;
    const key = `${commit}:${path}`;
    if (!cache.has(key)) cache.set(key, await git.fileLines(state.repoDir, commit, path));
    return cache.get(key);
  };
  const posted = [];
  const failed = [];
  let comments = state.comments;
  for (const comment of pending) {
    try {
      const fileText = comment.path && comment.line ? await lines(comment.side, comment.path) : null;
      const payload = ado.threadPayload(comment, (_side, line) => fileText?.[line - 1]?.length ?? null);
      const thread = await ado.createThread(config, info, payload);
      const record = { threadId: thread.id, at: new Date().toISOString() };
      comments = comments.map((c) => (c.id === comment.id ? { ...c, posted: record } : c));
      posted.push({ id: comment.id, threadId: thread.id });
      await writeAtomic(path, `${JSON.stringify({ ...state, comments }, null, 2)}\n`);
    } catch (error) {
      failed.push({ id: comment.id, error: error.message });
    }
  }
  if (posted.length) {
    const reviewFile = reviewPath(config, pr);
    const markdown = await readFile(reviewFile, "utf8");
    const date = new Date().toLocaleDateString("en-CA");
    const entries = posted.map(({ id, threadId }) => postedEntry(comments.find((c) => c.id === id), threadId));
    const paragraph = [`Posted ${posted.length} comment${posted.length > 1 ? "s" : ""} on ${date} from the Herdr review panel:`, ...entries].join("\n");
    const updated = appendPosted(markdown, paragraph);
    await writeAtomic(reviewFile, updated);
    await writeAtomic(path, `${JSON.stringify({ ...state, comments, reviewHash: hashText(updated) }, null, 2)}\n`);
  }
  return { posted, failed, comments };
}

async function approve(config, pr) {
  ado.requireHost(config);
  const info = await ado.pullRequest(config, pr);
  await ado.approve(config, info);
  const reviewFile = reviewPath(config, pr);
  if (existsSync(reviewFile)) {
    const markdown = await readFile(reviewFile, "utf8");
    const date = new Date().toLocaleDateString("en-CA");
    const updated = appendPosted(markdown, `Approved PR ${pr} on ${date} from the Herdr review panel.`);
    await writeAtomic(reviewFile, updated);
    const state = await readJson(statePath(config, pr));
    if (state) await writeAtomic(statePath(config, pr), `${JSON.stringify({ ...state, reviewHash: hashText(updated), myVote: 10 }, null, 2)}\n`);
  }
  return { approved: true };
}

async function open(pr) {
  const result = await run("herdr-app", ["do", "tab.new", "--name", `Review PR ${pr}`, "--mod", "pr-review", "--props", JSON.stringify({ pr })]);
  if (result.code !== 0) throw new Error((result.stderr || result.stdout).trim() || "herdr-app didn't open the tab");
  return { opened: JSON.parse(result.stdout || "{}") };
}

async function main(argv) {
  const [command, ...rest] = argv;
  const config = loadConfig();
  switch (command) {
    case "list": return list(config);
    case "find": return { review: reviewPath(config, prNumber(rest[0])) };
    case "config": return { config: { workspace: config.workspace, workDir: config.workDir, prFolder: config.prFolder, review: config.review } };
    case "load": return load(config, prNumber(rest[0]), { fetch: !rest.includes("--no-fetch") });
    case "save": return save(config, prNumber(rest[0]), rest[1] ?? "");
    case "post": return post(config, prNumber(rest[0]));
    case "approve": return approve(config, prNumber(rest[0]));
    case "open": return open(prNumber(rest[0]));
    default: throw new Error(command ? `Unknown command: ${command}\n${USAGE}` : USAGE);
  }
}

main(process.argv.slice(2)).then(
  (result) => process.stdout.write(`${JSON.stringify({ ok: true, ...result })}\n`),
  (error) => {
    process.stdout.write(`${JSON.stringify({ ok: false, error: error.message })}\n`);
    process.exitCode = 1;
  },
);
