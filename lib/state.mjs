import { createHash } from "node:crypto";

export const STATE_VERSION = 1;

export function hashText(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function fresh(finding) {
  return { ...finding, text: finding.original, approved: false, edited: false, posted: null };
}

export function mergeState(existing, review, reviewHash, pr) {
  if (!existing || existing.version !== STATE_VERSION) {
    return { version: STATE_VERSION, pr, reviewHash, comments: review.findings.map(fresh) };
  }
  const previous = new Map(existing.comments.filter((c) => c.origin === "agent").map((c) => [c.id, c]));
  const sameReading = review.findings.every((f) => previous.get(f.id)?.original === f.original || previous.get(f.id)?.posted);
  if (existing.reviewHash === reviewHash && sameReading) return existing;
  const comments = review.findings.map((finding) => {
    const old = previous.get(finding.id);
    previous.delete(finding.id);
    if (!old || (old.original !== finding.original && !old.posted)) return fresh(finding);
    return { ...old, title: finding.title, severity: finding.severity, path: finding.path, line: finding.line, endLine: finding.endLine, original: finding.original };
  });
  for (const old of previous.values()) if (old.posted) comments.push({ ...old, stale: true });
  for (const mine of existing.comments) if (mine.origin === "user") comments.push(mine);
  return { ...existing, reviewHash, comments };
}

const EDITABLE = ["text", "approved", "edited", "path", "line", "endLine", "side", "title"];

export function applySave(state, incoming) {
  if (!Array.isArray(incoming)) throw new Error("save expects a list of comments");
  const byId = new Map(state.comments.map((c) => [c.id, c]));
  const comments = [];
  for (const next of incoming) {
    if (!next || typeof next.id !== "string") throw new Error("every comment needs an id");
    const old = byId.get(next.id);
    if (old?.posted) { comments.push(old); continue; }
    if (old) {
      const merged = { ...old };
      for (const key of EDITABLE) if (key in next) merged[key] = next[key];
      merged.edited = old.origin === "agent" ? merged.text !== old.original : false;
      comments.push(merged);
      continue;
    }
    if (next.origin !== "user") throw new Error(`unknown comment ${next.id}`);
    if (typeof next.text !== "string" || !next.text.trim()) throw new Error("a new comment needs text");
    comments.push({
      id: next.id,
      origin: "user",
      severity: "user",
      title: "",
      path: next.path ?? null,
      line: next.line ?? null,
      endLine: next.endLine ?? next.line ?? null,
      side: next.side === "left" ? "left" : "right",
      text: next.text,
      original: next.text,
      approved: next.approved !== false,
      edited: false,
      posted: null,
    });
  }
  for (const old of state.comments) if (old.posted && !comments.some((c) => c.id === old.id)) comments.push(old);
  return { ...state, comments };
}

export function toPost(state) {
  return state.comments.filter((c) => c.approved && !c.posted && !c.stale && c.text.trim());
}
