const SECTIONS = [
  [/^##\s+Critical\b/i, "critical"],
  [/^##\s+Major\b/i, "major"],
  [/^##\s+Minor\b/i, "minor"],
  [/^##\s+Questions?\b/i, "question"],
];

const LOCATION = /^`([^`]+?)(?::(\d+)(?:\s*[-–]\s*(\d+))?)?`\s*(.*)$/;
const GENERAL = /^General\b:?\s*(.*)$/i;
const COMMENT_BULLET = /^- \*\*Comment:\*\*\s*(.*)$/;
const ANY_BULLET = /^- \*\*[^*]+:\*\*/;
const PLACEHOLDER_POSTED = /^(\(?nothing( yet)?\)?|none|nothing[;,.].*|no comments.*)\.?$/i;

function sectionOf(line) {
  for (const [pattern, name] of SECTIONS) if (pattern.test(line)) return name;
  return null;
}

function parseHeading(rest) {
  const located = LOCATION.exec(rest);
  if (located) {
    const [, path, line, end, title] = located;
    const start = line ? Number(line) : null;
    const last = end ? Number(end) : start;
    return { path, line: start, endLine: last && start && last >= start ? last : start, title: title.trim() };
  }
  const general = GENERAL.exec(rest);
  if (general) return { path: null, line: null, endLine: null, title: general[1].trim() || "General" };
  return { path: null, line: null, endLine: null, title: rest.trim() };
}

function dedent(lines) {
  const body = lines.map((l) => l.replace(/^ {2}/, "").replace(/\s+$/, ""));
  while (body.length && !body[body.length - 1].trim()) body.pop();
  while (body.length && !body[0].trim()) body.shift();
  const filled = body.filter((l) => l.trim());
  if (filled.length && filled.every((l) => /^\s*>/.test(l))) {
    return body.map((l) => l.replace(/^\s*> ?/, "")).join("\n").trim();
  }
  return body.join("\n").trim();
}

function commentText(body) {
  const start = body.findIndex((l) => COMMENT_BULLET.test(l));
  if (start < 0) return null;
  const lines = [COMMENT_BULLET.exec(body[start])[1]];
  let inFence = false;
  let plain = false;
  for (let i = start + 1; i < body.length; i++) {
    const line = body[i];
    if (!lines.some((l) => l.trim()) && /^[^\s>]/.test(line)) plain = true;
    if (!inFence && ANY_BULLET.test(line)) break;
    if (!inFence && !plain && /^\S/.test(line) && !/^>/.test(line)) break;
    if (/^\s*```/.test(line)) inFence = !inFence;
    lines.push(line);
  }
  return dedent(lines);
}

export function parseReview(markdown) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const titleLine = lines.find((l) => l.startsWith("# "));
  const heading = titleLine ? titleLine.replace(/^#\s+(Code review:\s*)?/, "") : "";
  const [, ...titleParts] = heading.split(" · ");
  const verdict = (lines.find((l) => /^Verdict:/i.test(l)) ?? "").replace(/^Verdict:\s*/i, "").trim() || null;

  const findings = [];
  let section = null;
  let current = null;
  let inFence = false;
  const finish = () => {
    if (!current) return;
    const text = commentText(current.body);
    const fallback = dedent(current.body.filter((l) => !/^```/.test(l)));
    findings.push({
      id: `${current.severity}-${current.number}`,
      origin: "agent",
      severity: current.severity,
      number: current.number,
      title: current.title,
      path: current.path,
      line: current.line,
      endLine: current.endLine,
      side: "right",
      drafted: text !== null,
      original: text ?? fallback,
    });
    current = null;
  };

  for (const line of lines) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    if (!inFence && /^## /.test(line)) {
      finish();
      section = sectionOf(line);
      continue;
    }
    if (!section) continue;
    const h3 = !inFence && /^### (\d+)\.\s+(.*)$/.exec(line);
    if (h3) {
      finish();
      current = { severity: section, number: Number(h3[1]), ...parseHeading(h3[2]), body: [] };
      continue;
    }
    if (current) current.body.push(line);
  }
  finish();

  return {
    title: titleParts.join(" · ") || heading,
    verdict,
    findings,
    postedBefore: postedBefore(lines),
    approvedByMe: approvedHere(lines),
  };
}

function postedSection(lines) {
  const start = lines.findIndex((l) => /^## Posted\b/.test(l));
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end < 0) end = lines.length;
  return { start, end };
}

function approvedHere(lines) {
  const section = postedSection(lines);
  return Boolean(section) && lines.slice(section.start + 1, section.end).some((l) => /^Approved PR \d+ on\b/.test(l.trim()));
}

function postedBefore(lines) {
  const section = postedSection(lines);
  if (!section) return false;
  const body = lines.slice(section.start + 1, section.end).map((l) => l.trim()).filter(Boolean);
  return body.length > 0 && !(body.length === 1 && PLACEHOLDER_POSTED.test(body[0]));
}

export function postedEntry(comment, threadId) {
  const where = comment.path
    ? `\`/${comment.path}${comment.line ? `:${comment.line}${comment.endLine && comment.endLine !== comment.line ? `-${comment.endLine}` : ""}` : ""}\``
    : "general";
  const what = comment.title || firstLine(comment.text);
  return `- Thread ${threadId}: ${where}${what ? ` (${what})` : ""}`;
}

function firstLine(text) {
  const line = (text ?? "").split("\n").find((l) => l.trim()) ?? "";
  return line.length > 80 ? `${line.slice(0, 77)}…` : line;
}

export function appendPosted(markdown, paragraph) {
  const lines = markdown.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const section = postedSection(lines);
  if (!section) return `${lines.join("\n")}\n\n## Posted\n${paragraph}\n`;
  const body = lines.slice(section.start + 1, section.end);
  const filled = body.map((l) => l.trim()).filter(Boolean);
  const placeholder = filled.length === 0 || (filled.length === 1 && PLACEHOLDER_POSTED.test(filled[0]));
  const kept = placeholder ? [] : body;
  while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
  const next = [...kept, ...(kept.length ? [""] : []), paragraph];
  const tail = lines.slice(section.end);
  return [...lines.slice(0, section.start + 1), ...next, ...(tail.length ? ["", ...tail] : [])].join("\n") + "\n";
}
