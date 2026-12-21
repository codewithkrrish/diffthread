// diffthread engine — Myers diff over lines, then again over words inside
// the lines that changed. No dependencies; runs in the browser and in Node
// (the tests import this exact file).

const DEFAULTS = {
  ignoreWhitespace: false,
  ignoreCase: false,
  ignoreBlankLines: false,
};

/**
 * Split text into lines without losing a trailing empty line.
 * "" is zero lines (an empty editor), "a\n" is one line plus the cursor
 * sitting on a fresh second line — editors show it that way, so we do too,
 * except that a single trailing newline shouldn't count as a change.
 */
export function splitLines(text) {
  if (text === "") return [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function normalize(value, options) {
  let out = value;
  if (options.ignoreWhitespace) out = out.replace(/\s+/g, " ").trim();
  if (options.ignoreCase) out = out.toLowerCase();
  return out;
}

/**
 * Myers O(ND) diff of two arrays. `equals(a, b)` decides a match.
 * Returns ops in order: { type: "same" | "del" | "add", aIndex, bIndex }
 * where the index that doesn't apply is -1.
 *
 * Common prefix/suffix are trimmed first — most real edits touch a small
 * middle, and this keeps the trace tiny even on big files.
 */
export function diffSequences(a, b, equals) {
  let start = 0;
  while (start < a.length && start < b.length && equals(a[start], b[start])) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && equals(a[endA - 1], b[endB - 1])) {
    endA--;
    endB--;
  }

  const ops = [];
  for (let i = 0; i < start; i++) ops.push({ type: "same", aIndex: i, bIndex: i });
  ops.push(...myersMiddle(a.slice(start, endA), b.slice(start, endB), equals, start, start));
  for (let i = 0; endA + i < a.length; i++) {
    ops.push({ type: "same", aIndex: endA + i, bIndex: endB + i });
  }
  return ops;
}

function myersMiddle(a, b, equals, offsetA, offsetB) {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((_, j) => ({ type: "add", aIndex: -1, bIndex: offsetB + j }));
  if (m === 0) return a.map((_, i) => ({ type: "del", aIndex: offsetA + i, bIndex: -1 }));

  const max = n + m;
  const offset = max;
  // trace[d] is the V array *before* depth d ran, which is what the
  // backtrack needs to retrace each step.
  const trace = [];
  let v = new Int32Array(2 * max + 1);
  let foundDepth = -1;

  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    const next = new Int32Array(2 * max + 1);
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1]; // down: insertion into a
      } else {
        x = v[offset + k - 1] + 1; // right: deletion from a
      }
      let y = x - k;
      while (x < n && y < m && equals(a[x], b[y])) {
        x++;
        y++;
      }
      next[offset + k] = x;
      if (x >= n && y >= m) {
        v = next;
        foundDepth = d;
        break outer;
      }
    }
    v = next;
  }

  // Walk the trace backwards from (n, m) to (0, 0).
  const reversed = [];
  let x = n;
  let y = m;
  for (let d = foundDepth; d > 0; d--) {
    const prevV = trace[d]; // V before depth d
    const k = x - y;
    let prevK;
    if (k === -d || (k !== d && prevV[offset + k - 1] < prevV[offset + k + 1])) {
      prevK = k + 1; // came down (insertion)
    } else {
      prevK = k - 1; // came right (deletion)
    }
    const prevX = prevV[offset + prevK];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      reversed.push({ type: "same", aIndex: offsetA + x - 1, bIndex: offsetB + y - 1 });
      x--;
      y--;
    }
    if (x === prevX) {
      reversed.push({ type: "add", aIndex: -1, bIndex: offsetB + y - 1 });
      y--;
    } else {
      reversed.push({ type: "del", aIndex: offsetA + x - 1, bIndex: -1 });
      x--;
    }
  }
  while (x > 0 && y > 0) {
    reversed.push({ type: "same", aIndex: offsetA + x - 1, bIndex: offsetB + y - 1 });
    x--;
    y--;
  }
  return reversed.reverse();
}

// Words, whitespace runs, and single punctuation marks. Unicode-aware so
// Hindi / accented text tokenises as words, not confetti.
// \p{M} keeps combining marks (Devanagari matras, accents) attached to
// their base letter instead of splitting the word apart.
const TOKEN_RE = /[\p{L}\p{M}\p{N}_]+|\s+|[^\s\p{L}\p{M}\p{N}_]/gu;

export function tokenize(line) {
  return line.match(TOKEN_RE) ?? [];
}

/**
 * Word-level parts for a changed line pair.
 * Returns { aParts, bParts } where each part is { text, changed }.
 */
export function diffWords(aLine, bLine, options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const aTokens = tokenize(aLine);
  const bTokens = tokenize(bLine);
  const ops = diffSequences(aTokens, bTokens, (x, y) =>
    normalize(x, opts) === normalize(y, opts),
  );
  const aParts = [];
  const bParts = [];
  for (const op of ops) {
    if (op.type !== "add") {
      aParts.push({ text: aTokens[op.aIndex], changed: op.type === "del" });
    }
    if (op.type !== "del") {
      bParts.push({ text: bTokens[op.bIndex], changed: op.type === "add" });
    }
  }
  return { aParts: mergeParts(aParts), bParts: mergeParts(bParts) };
}

function mergeParts(parts) {
  const out = [];
  for (const part of parts) {
    const last = out[out.length - 1];
    if (last && last.changed === part.changed) last.text += part.text;
    else out.push({ ...part });
  }
  return out;
}

/**
 * Full line diff of two texts.
 *
 * Returns { rows, stats } where a row is one of:
 *   { type: "same",   aLine, bLine, aText, bText }
 *   { type: "add",    aLine: null, bLine, aText: null, bText }
 *   { type: "del",    aLine, bLine: null, aText, bText: null }
 *   { type: "change", aLine, bLine, aText, bText, aParts, bParts }
 * Line numbers are 1-based positions in the original text, even when
 * blank lines are being ignored.
 */
export function diffLines(aText, bText, options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const keep = (lines) =>
    lines
      .map((text, i) => ({ text, line: i + 1 }))
      .filter((entry) => !(opts.ignoreBlankLines && entry.text.trim() === ""));
  const a = keep(splitLines(aText));
  const b = keep(splitLines(bText));

  const ops = diffSequences(a, b, (x, y) =>
    normalize(x.text, opts) === normalize(y.text, opts),
  );

  // Pair up each run of deletions with the additions that follow it:
  // the first min(dels, adds) become "change" rows with word highlights,
  // the leftovers stay plain add/del. That's how every diff viewer reads.
  const rows = [];
  let i = 0;
  while (i < ops.length) {
    if (ops[i].type === "same") {
      const op = ops[i++];
      rows.push({
        type: "same",
        aLine: a[op.aIndex].line,
        bLine: b[op.bIndex].line,
        aText: a[op.aIndex].text,
        bText: b[op.bIndex].text,
      });
      continue;
    }
    const dels = [];
    const adds = [];
    while (i < ops.length && ops[i].type !== "same") {
      (ops[i].type === "del" ? dels : adds).push(ops[i]);
      i++;
    }
    const paired = Math.min(dels.length, adds.length);
    for (let p = 0; p < paired; p++) {
      const aEntry = a[dels[p].aIndex];
      const bEntry = b[adds[p].bIndex];
      const { aParts, bParts } = diffWords(aEntry.text, bEntry.text, opts);
      rows.push({
        type: "change",
        aLine: aEntry.line,
        bLine: bEntry.line,
        aText: aEntry.text,
        bText: bEntry.text,
        aParts,
        bParts,
      });
    }
    for (let p = paired; p < dels.length; p++) {
      const aEntry = a[dels[p].aIndex];
      rows.push({ type: "del", aLine: aEntry.line, bLine: null, aText: aEntry.text, bText: null });
    }
    for (let p = paired; p < adds.length; p++) {
      const bEntry = b[adds[p].bIndex];
      rows.push({ type: "add", aLine: null, bLine: bEntry.line, aText: null, bText: bEntry.text });
    }
  }

  const stats = { added: 0, removed: 0, changed: 0, unchanged: 0 };
  for (const row of rows) {
    if (row.type === "add") stats.added++;
    else if (row.type === "del") stats.removed++;
    else if (row.type === "change") stats.changed++;
    else stats.unchanged++;
  }
  const total = Math.max(a.length, b.length);
  stats.similarity = total === 0 ? 100 : Math.round((stats.unchanged / total) * 100);
  stats.aLines = a.length;
  stats.bLines = b.length;
  return { rows, stats };
}

/**
 * Render rows as a standard unified diff (the .diff / .patch format
 * `git apply` and `patch` understand), with `context` unchanged lines
 * around each hunk.
 */
export function toUnifiedPatch(rows, { aName = "original", bName = "changed", context = 3 } = {}) {
  const changedIdx = rows
    .map((row, idx) => (row.type === "same" ? -1 : idx))
    .filter((idx) => idx !== -1);
  if (changedIdx.length === 0) return "";

  // Group changed rows into hunks, merging ones whose context overlaps.
  const hunks = [];
  let hunkStart = Math.max(0, changedIdx[0] - context);
  let hunkEnd = Math.min(rows.length - 1, changedIdx[0] + context);
  for (const idx of changedIdx.slice(1)) {
    if (idx - context <= hunkEnd + 1) {
      hunkEnd = Math.min(rows.length - 1, idx + context);
    } else {
      hunks.push([hunkStart, hunkEnd]);
      hunkStart = Math.max(0, idx - context);
      hunkEnd = Math.min(rows.length - 1, idx + context);
    }
  }
  hunks.push([hunkStart, hunkEnd]);

  const out = [`--- ${aName}`, `+++ ${bName}`];
  for (const [from, to] of hunks) {
    const slice = rows.slice(from, to + 1);
    const aStart = slice.find((r) => r.aLine !== null)?.aLine ?? 0;
    const bStart = slice.find((r) => r.bLine !== null)?.bLine ?? 0;
    const aCount = slice.filter((r) => r.aText !== null).length;
    const bCount = slice.filter((r) => r.bText !== null).length;
    out.push(`@@ -${aStart},${aCount} +${bStart},${bCount} @@`);
    for (const row of slice) {
      if (row.type === "same") out.push(` ${row.aText}`);
      else if (row.type === "del") out.push(`-${row.aText}`);
      else if (row.type === "add") out.push(`+${row.bText}`);
      else {
        out.push(`-${row.aText}`);
        out.push(`+${row.bText}`);
      }
    }
  }
  return out.join("\n") + "\n";
}
