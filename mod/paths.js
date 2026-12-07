export const DEFAULTS = { workDir: ".work", prFolder: "PR-{pr}", review: "*code-review.md" };

function escape(text) {
  return text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

export function globRegExp(glob) {
  return new RegExp(`^${glob.split("*").map((part) => escape(part).replace(/\?/g, "[^/]")).join("[^/]*")}$`, "i");
}

export function prFolderName(pattern, pr) {
  return pattern.split("{pr}").join(String(pr));
}

export function prFromFolder(pattern, name) {
  const [before, after = ""] = pattern.split("{pr}");
  const match = new RegExp(`^${escape(before)}(\\d+)${escape(after)}$`).exec(name);
  return match ? Number(match[1]) : null;
}

export function pickReview(names, glob) {
  const matches = globRegExp(glob);
  return names.filter((name) => matches.test(name)).sort().pop() ?? null;
}

export function sidecarName(review) {
  return `${review.replace(/\.md$/i, "")}.comments.json`;
}
