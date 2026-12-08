import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runOk } from "./run.mjs";

function azEnv(config) {
  return config.azureConfigDir ? { AZURE_CONFIG_DIR: config.azureConfigDir } : {};
}

async function az(config, args, options = {}) {
  const out = await runOk("az", [...args, "--organization", config.org, "-o", "json"], { env: azEnv(config), ...options });
  return out.trim() ? JSON.parse(out) : null;
}

export function requireHost(config) {
  if (!config.org || !config.project) {
    throw new Error("No Azure DevOps organization or project: add a `- Code: Azure DevOps, organization <org>, project \"<project>\"` line to CLAUDE.md, or set ADO_ORG and ADO_PROJECT");
  }
}

export async function me(config) {
  const out = await runOk("az", ["account", "show", "--query", "user.name", "-o", "tsv"], { env: azEnv(config) });
  return out.trim().toLowerCase();
}

const branch = (ref) => (ref ?? "").replace(/^refs\/heads\//, "");

export async function pullRequest(config, id) {
  const pr = await az(config, ["repos", "pr", "show", "--id", String(id)]);
  return {
    id: pr.pullRequestId,
    title: pr.title,
    status: pr.status,
    isDraft: Boolean(pr.isDraft),
    author: pr.createdBy?.displayName ?? null,
    repo: pr.repository?.name,
    repoId: pr.repository?.id,
    sshUrl: pr.repository?.sshUrl ?? null,
    project: pr.repository?.project?.name ?? config.project,
    source: branch(pr.sourceRefName),
    target: branch(pr.targetRefName),
    head: pr.lastMergeSourceCommit?.commitId ?? null,
    reviewers: (pr.reviewers ?? []).map((r) => ({ name: r.displayName, uniqueName: (r.uniqueName ?? "").toLowerCase(), vote: r.vote })),
    url: `${config.org}/${encodeURIComponent(pr.repository?.project?.name ?? config.project)}/_git/${encodeURIComponent(pr.repository?.name)}/pullrequest/${pr.pullRequestId}`,
  };
}

function threadRoute(config, pr) {
  return [
    "devops", "invoke", "--area", "git", "--resource", "pullRequestThreads",
    "--route-parameters", `project=${pr.project ?? config.project}`, `repositoryId=${pr.repoId}`, `pullRequestId=${pr.id}`,
    "--api-version", "7.1",
  ];
}

export async function threads(config, pr) {
  const result = await az(config, threadRoute(config, pr));
  return result?.value ?? [];
}

export function threadPayload(comment, lineLength) {
  const payload = {
    comments: [{ parentCommentId: 0, content: comment.text.trim(), commentType: 1 }],
    status: 1,
  };
  if (!comment.path) return payload;
  const context = { filePath: `/${comment.path.replace(/^\/+/, "")}` };
  if (comment.line) {
    const start = comment.line;
    const end = comment.endLine && comment.endLine >= start ? comment.endLine : start;
    const side = comment.side === "left" ? "left" : "right";
    context[`${side}FileStart`] = { line: start, offset: 1 };
    context[`${side}FileEnd`] = { line: end, offset: Math.max(1, (lineLength(side, end) ?? 0) + 1) };
  }
  payload.threadContext = context;
  return payload;
}

export async function createThread(config, pr, payload) {
  const dir = await mkdtemp(join(tmpdir(), "pr-review-"));
  try {
    const file = join(dir, "thread.json");
    await writeFile(file, JSON.stringify(payload));
    return await az(config, [...threadRoute(config, pr), "--http-method", "POST", "--in-file", file]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function approve(config, pr) {
  return az(config, ["repos", "pr", "set-vote", "--id", String(pr.id), "--vote", "approve"]);
}

export function existingLineThreads(list, myName) {
  const mine = [];
  for (const thread of list) {
    if (thread.isDeleted) continue;
    const first = thread.comments?.[0];
    if (!first || (first.author?.uniqueName ?? "").toLowerCase() !== myName) continue;
    const context = thread.threadContext ?? {};
    mine.push({
      id: thread.id,
      path: context.filePath ? context.filePath.replace(/^\//, "") : null,
      line: context.rightFileStart?.line ?? context.leftFileStart?.line ?? null,
      content: first.content ?? "",
    });
  }
  return mine;
}
