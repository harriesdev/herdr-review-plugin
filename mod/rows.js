const untab = (text) => text.replace(/\t/g, "    ");

export function unifiedRows(lines) {
  const rows = [];
  let oldLine = 0;
  let newLine = 0;
  for (const raw of lines) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(raw);
    if (header) {
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      rows.push({ kind: "@", text: raw });
      continue;
    }
    const kind = raw[0];
    const text = untab(raw.slice(1)) || " ";
    if (kind === "+") rows.push({ kind, right: newLine++, text });
    else if (kind === "-") rows.push({ kind, left: oldLine++, text });
    else rows.push({ kind: " ", left: oldLine++, right: newLine++, text });
  }
  return rows;
}

export function splitRows(lines) {
  const rows = [];
  let removed = [];
  let added = [];
  const flush = () => {
    const n = Math.max(removed.length, added.length);
    for (let i = 0; i < n; i++) {
      const l = removed[i];
      const r = added[i];
      rows.push({
        kind: "~",
        left: l?.left,
        leftText: l?.text ?? null,
        leftKind: l ? "-" : null,
        right: r?.right,
        rightText: r?.text ?? null,
        rightKind: r ? "+" : null,
      });
    }
    removed = [];
    added = [];
  };
  for (const row of unifiedRows(lines)) {
    if (row.kind === "-") { if (added.length) flush(); removed.push(row); continue; }
    if (row.kind === "+") { added.push(row); continue; }
    flush();
    if (row.kind === "@") rows.push({ kind: "@", text: row.text });
    else rows.push({ kind: " ", left: row.left, leftText: row.text, leftKind: " ", right: row.right, rightText: row.text, rightKind: " " });
  }
  flush();
  return rows;
}

export function rowIndex(rows, side, line, path) {
  if (!line) return -1;
  const key = side === "left" ? "left" : "right";
  return rows.findIndex((row) => (path === undefined || row.path === path) && row[key] === line && (side === "left" ? row.kind === "-" || row.leftKind === "-" || row.kind === " " : true));
}

const CONTEXT = 3;

export function allFilesRows(files, comments, context = CONTEXT) {
  const rows = [];
  for (const file of files) {
    rows.push({ kind: "file", path: file.path, file });
    if (file.binary) {
      rows.push({ kind: "note", path: file.path, text: "Binary file" });
      continue;
    }
    const own = splitRows(file.lines ?? []).filter((row) => row.kind !== "@");
    const keep = own.map(() => false);
    const show = (i) => {
      for (let j = Math.max(0, i - context); j <= Math.min(own.length - 1, i + context); j++) keep[j] = true;
    };
    own.forEach((row, i) => { if (row.kind === "~") show(i); });
    for (const comment of comments) {
      if (comment.path !== file.path || !comment.line) continue;
      for (let line = comment.line; line <= Math.max(comment.line, comment.endLine ?? comment.line); line++) {
        const i = rowIndex(own, comment.side, line);
        if (i >= 0) show(i);
      }
    }
    let hidden = 0;
    const fold = () => {
      if (hidden) rows.push({ kind: "gap", path: file.path, count: hidden });
      hidden = 0;
    };
    own.forEach((row, i) => {
      if (!keep[i]) { hidden++; return; }
      fold();
      rows.push({ ...row, path: file.path });
    });
    fold();
  }
  return rows;
}

export function allFilesItems(rows, comments, sizeOf) {
  const headers = new Map();
  rows.forEach((row, i) => { if (row.kind === "file") headers.set(row.path, i); });
  const under = new Map();
  for (const comment of comments) {
    if (!comment.path || !headers.has(comment.path)) continue;
    const end = comment.endLine && comment.endLine >= (comment.line ?? 0) ? comment.endLine : comment.line;
    const at = rowIndex(rows, comment.side, end, comment.path);
    const i = at < 0 ? headers.get(comment.path) : at;
    (under.get(i) ?? under.set(i, []).get(i)).push({ comment, outside: at < 0 && Boolean(comment.line) });
  }
  const items = [];
  rows.forEach((row, i) => {
    items.push({ key: `r:${i}`, kind: "row", i });
    for (const { comment, outside } of under.get(i) ?? []) items.push({ key: `c:${comment.id}`, kind: "comment", comment, outside, height: sizeOf(comment) });
  });
  return items;
}

export function itemAt(sizes, y) {
  let top = 0;
  for (let i = 0; i < sizes.length; i++) {
    top += sizes[i];
    if (y < top) return i;
  }
  return Math.max(0, sizes.length - 1);
}

export function commentSpan(comment) {
  if (!comment.path) return "general";
  if (!comment.line) return "whole file";
  const prefix = comment.side === "left" ? "old " : "";
  return comment.endLine && comment.endLine !== comment.line ? `${prefix}lines ${comment.line}–${comment.endLine}` : `${prefix}line ${comment.line}`;
}

export function wrappedLines(text, charsPerLine) {
  const width = Math.max(20, charsPerLine);
  return (text || " ").split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / width)), 0);
}

export function layoutItems(rows, comments, path, sizeOf) {
  const under = new Map();
  const top = [];
  for (const comment of comments) {
    if (comment.path !== path) continue;
    const end = comment.endLine && comment.endLine >= (comment.line ?? 0) ? comment.endLine : comment.line;
    const at = rowIndex(rows, comment.side, end);
    if (at < 0) top.push(comment);
    else (under.get(at) ?? under.set(at, []).get(at)).push(comment);
  }
  const items = top.map((comment) => ({ key: `c:${comment.id}`, kind: "comment", comment, outside: Boolean(comment.line), height: sizeOf(comment) }));
  rows.forEach((row, i) => {
    items.push({ key: `r:${i}`, kind: "row", i });
    for (const comment of under.get(i) ?? []) items.push({ key: `c:${comment.id}`, kind: "comment", comment, outside: false, height: sizeOf(comment) });
  });
  return items;
}

function markKind(row) {
  if (!row) return null;
  if (row.kind === "+") return "add";
  if (row.kind === "-") return "del";
  if (row.kind !== "~") return null;
  return row.leftKind && row.rightKind ? "change" : row.rightKind ? "add" : "del";
}

export function firstChange(rows, items) {
  const at = items.findIndex((it) => it.kind === "comment" || markKind(rows[it.i]));
  return Math.max(0, at);
}

export function changeMarks(rows, items, sizes) {
  const total = sizes.reduce((sum, h) => sum + h, 0);
  if (!total) return [];
  const marks = [];
  let y = 0;
  items.forEach((it, i) => {
    const kind = it.kind === "comment" ? "comment" : markKind(rows[it.i]);
    const last = marks[marks.length - 1];
    if (kind && last?.kind === kind && last.end === y) last.end = y + sizes[i];
    else if (kind) marks.push({ kind, index: i, start: y, end: y + sizes[i] });
    y += sizes[i];
  });
  return marks.map((m) => ({ kind: m.kind, index: m.index, top: m.start / total, height: (m.end - m.start) / total }));
}

export function clickTarget(row, view) {
  if (!row || ["@", "file", "gap", "note"].includes(row.kind)) return null;
  if (view === "unified") {
    if (row.kind === "-") return { side: "left", line: row.left };
    return { side: "right", line: row.right };
  }
  if (row.right) return { side: "right", line: row.right };
  if (row.left) return { side: "left", line: row.left };
  return null;
}
