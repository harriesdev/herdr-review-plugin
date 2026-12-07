const MAX_LINES_PER_FILE = 20000;

function stripPrefix(path) {
  if (path === "/dev/null") return null;
  return path.replace(/^"|"$/g, "").replace(/^[ab]\//, "");
}

function fromHeader(header) {
  const match = /^a\/(.+) b\/(.+)$/.exec(header);
  return match ? { old: match[1], new: match[2] } : { old: null, new: null };
}

export function parseDiff(text) {
  const files = [];
  const chunks = text.replace(/\r\n/g, "\n").split(/^diff --git /m).slice(1);
  for (const chunk of chunks) {
    const lines = chunk.replace(/\n$/, "").split("\n");
    const guess = fromHeader(lines[0]);
    let oldPath = guess.old;
    let newPath = guess.new;
    let status = "M";
    let binary = false;
    let i = 1;
    for (; i < lines.length && !lines[i].startsWith("@@"); i++) {
      const line = lines[i];
      if (line.startsWith("new file mode")) status = "A";
      else if (line.startsWith("deleted file mode")) status = "D";
      else if (line.startsWith("rename from ")) { oldPath = line.slice(12); status = "R"; }
      else if (line.startsWith("rename to ")) newPath = line.slice(10);
      else if (line.startsWith("Binary files ")) binary = true;
      else if (line.startsWith("--- ")) oldPath = stripPrefix(line.slice(4)) ?? oldPath;
      else if (line.startsWith("+++ ")) {
        const target = stripPrefix(line.slice(4));
        if (target) newPath = target;
      }
    }
    const body = lines.slice(i).filter((l) => !l.startsWith("\\ No newline"));
    let add = 0;
    let del = 0;
    for (const line of body) {
      if (line.startsWith("+")) add++;
      else if (line.startsWith("-")) del++;
    }
    files.push({
      path: status === "D" ? oldPath : newPath,
      oldPath: status === "R" ? oldPath : null,
      status,
      binary,
      add,
      del,
      truncated: body.length > MAX_LINES_PER_FILE,
      lines: body.slice(0, MAX_LINES_PER_FILE).map((l) => (l.length > 2000 ? `${l.slice(0, 2000)}…` : l)),
    });
  }
  return files;
}

export function hunkLines(file) {
  const covered = { right: new Set(), left: new Set() };
  let oldLine = 0;
  let newLine = 0;
  for (const line of file.lines) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (header) { oldLine = Number(header[1]); newLine = Number(header[2]); continue; }
    if (line.startsWith("+")) covered.right.add(newLine++);
    else if (line.startsWith("-")) covered.left.add(oldLine++);
    else { covered.right.add(newLine++); covered.left.add(oldLine++); }
  }
  return covered;
}
