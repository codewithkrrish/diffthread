import { test } from "node:test";
import assert from "node:assert/strict";
import { diffLines, diffSequences, diffWords, splitLines, toUnifiedPatch } from "../src/diff.js";

test("identical texts are all unchanged", () => {
  const { rows, stats } = diffLines("a\nb\nc", "a\nb\nc");
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.type === "same"));
  assert.equal(stats.similarity, 100);
});

test("empty inputs", () => {
  assert.deepEqual(diffLines("", "").rows, []);
  assert.equal(diffLines("", "").stats.similarity, 100);
  const added = diffLines("", "one\ntwo");
  assert.equal(added.stats.added, 2);
  const removed = diffLines("one\ntwo", "");
  assert.equal(removed.stats.removed, 2);
});

test("insert and delete in the middle", () => {
  const { rows, stats } = diffLines("a\nb\nc", "a\nx\nb\nc");
  assert.equal(stats.added, 1);
  assert.equal(rows[1].type, "add");
  assert.equal(rows[1].bText, "x");
  assert.equal(rows[1].bLine, 2);

  const del = diffLines("a\nx\nb\nc", "a\nb\nc");
  assert.equal(del.stats.removed, 1);
  assert.equal(del.rows[1].aText, "x");
});

test("changed line pairs up with word highlights", () => {
  const { rows, stats } = diffLines("the quick brown fox", "the quick red fox jumps");
  assert.equal(stats.changed, 1);
  const row = rows[0];
  assert.equal(row.type, "change");
  const aChanged = row.aParts.filter((p) => p.changed).map((p) => p.text).join("");
  const bChanged = row.bParts.filter((p) => p.changed).map((p) => p.text).join("");
  assert.equal(aChanged, "brown");
  assert.match(bChanged, /red/);
  assert.match(bChanged, /jumps/);
});

test("moved block reads as delete + insert, rest unchanged", () => {
  const a = "1\n2\n3\n4\n5";
  const b = "3\n4\n5\n1\n2";
  const { stats } = diffLines(a, b);
  assert.equal(stats.unchanged, 3);
  assert.equal(stats.added + stats.removed + stats.changed * 2, 4);
});

test("unicode lines and words", () => {
  const { rows } = diffLines("नमस्ते दुनिया\ncafé ☕", "नमस्ते दोस्त\ncafé ☕");
  assert.equal(rows[0].type, "change");
  assert.equal(rows[1].type, "same");
  const { aParts } = diffWords("नमस्ते दुनिया", "नमस्ते दोस्त");
  assert.ok(aParts.some((p) => p.changed && p.text.includes("दुनिया")));
});

test("ignore whitespace / case / blank lines", () => {
  assert.equal(diffLines("a  b", "a b", { ignoreWhitespace: true }).stats.changed, 0);
  assert.equal(diffLines("Hello", "hello", { ignoreCase: true }).stats.changed, 0);
  const blank = diffLines("a\n\nb", "a\nb", { ignoreBlankLines: true });
  assert.equal(blank.stats.removed, 0);
  // original line numbers survive the blank filtering
  assert.equal(blank.rows[1].aLine, 3);
});

test("CRLF and trailing newline don't count as changes", () => {
  assert.equal(diffLines("a\r\nb\r\n", "a\nb").stats.similarity, 100);
  assert.deepEqual(splitLines(""), []);
  assert.deepEqual(splitLines("a\n"), ["a"]);
});

test("unified patch format", () => {
  const { rows } = diffLines("a\nb\nc\nd\ne", "a\nb\nX\nd\ne");
  const patch = toUnifiedPatch(rows, { aName: "old.txt", bName: "new.txt" });
  assert.match(patch, /^--- old\.txt\n\+\+\+ new\.txt\n@@ -1,5 \+1,5 @@/);
  assert.match(patch, /\n-c\n\+X\n/);
  assert.equal(toUnifiedPatch(diffLines("a", "a").rows), "");
});

test("patch hunks split when changes are far apart", () => {
  const a = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
  const b = a.replace("line 2", "LINE TWO").replace("line 27", "LINE 27!");
  const patch = toUnifiedPatch(diffLines(a, b).rows);
  assert.equal(patch.match(/@@/g).length, 4); // two hunks, two @@ each
});

test("myers matches brute-force edit distance on random small inputs", () => {
  // Deterministic pseudo-random so failures reproduce.
  let seed = 42;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const alphabet = ["a", "b", "c"];
  const pick = () => alphabet[Math.floor(rand() * alphabet.length)];

  const lcs = (x, y) => {
    const dp = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--)
        dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    return dp[0][0];
  };

  for (let trial = 0; trial < 300; trial++) {
    const a = Array.from({ length: Math.floor(rand() * 9) }, pick);
    const b = Array.from({ length: Math.floor(rand() * 9) }, pick);
    const ops = diffSequences(a, b, (x, y) => x === y);
    // Applying the ops must rebuild b exactly, consuming a exactly.
    const rebuilt = ops.filter((o) => o.type !== "del").map((o) => b[o.bIndex]);
    assert.deepEqual(rebuilt, b, `rebuild failed: ${a} -> ${b}`);
    const consumed = ops.filter((o) => o.type !== "add").map((o) => a[o.aIndex]);
    assert.deepEqual(consumed, a, `consume failed: ${a} -> ${b}`);
    // And it must be a shortest edit script.
    const edits = ops.filter((o) => o.type !== "same").length;
    assert.equal(edits, a.length + b.length - 2 * lcs(a, b), `not minimal: ${a} -> ${b}`);
  }
});
