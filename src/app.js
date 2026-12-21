import { diffLines, splitLines, toUnifiedPatch } from "./diff.js";

const $ = (id) => document.getElementById(id);
const els = {
  textA: $("text-a"), textB: $("text-b"),
  nameA: $("name-a"), nameB: $("name-b"),
  metaA: $("meta-a"), metaB: $("meta-b"),
  editorA: $("editor-a"), editorB: $("editor-b"),
  fileA: $("file-a"), fileB: $("file-b"),
  viewSplit: $("view-split"), viewUnified: $("view-unified"),
  optWhitespace: $("opt-whitespace"), optCase: $("opt-case"),
  optBlank: $("opt-blank"), optContext: $("opt-context"),
  result: $("result"), resultEmpty: $("result-empty"), resultIdentical: $("result-identical"),
  statAdded: $("stat-added"), statRemoved: $("stat-removed"),
  statChanged: $("stat-changed"), statSimilarity: $("stat-similarity"),
  similarityFill: $("similarity-fill"),
  toast: $("toast"),
};

const SAMPLE_A = `server {
  listen 8080;
  host_name example.com;
  root /var/www/old-site;

  location / {
    try_files $uri $uri/ =404;
  }

  location /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
  }

  gzip off;
  access_log /var/log/nginx/access.log;
}`;

const SAMPLE_B = `server {
  listen 443 ssl;
  host_name example.com www.example.com;
  root /var/www/new-site;

  location / {
    try_files $uri $uri/ /index.html;
  }

  location /api/ {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
  }

  gzip on;
  gzip_types text/css application/javascript;
  access_log /var/log/nginx/access.log;
}`;

let view = "split";
let currentRows = [];
let changeAnchors = [];
let anchorCursor = -1;
let toastTimer = null;

function toast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  requestAnimationFrame(() => els.toast.classList.add("is-shown"));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.remove("is-shown");
    setTimeout(() => { els.toast.hidden = true; }, 300);
  }, 2600);
}

function options() {
  return {
    ignoreWhitespace: els.optWhitespace.checked,
    ignoreCase: els.optCase.checked,
    ignoreBlankLines: els.optBlank.checked,
  };
}

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function partsHtml(parts, kind) {
  if (!parts) return "";
  return parts
    .map((part) =>
      part.changed
        ? `<span class="word-${kind}">${escapeHtml(part.text)}</span>`
        : escapeHtml(part.text),
    )
    .join("");
}

// With "Changes only" on, long unchanged runs collapse to a fold line
// keeping 2 lines of context either side of a change.
function visibleRows(rows) {
  if (!els.optContext.checked) return rows.map((row) => ({ row }));
  const CONTEXT = 2;
  const keep = new Set();
  rows.forEach((row, idx) => {
    if (row.type !== "same") {
      for (let j = Math.max(0, idx - CONTEXT); j <= Math.min(rows.length - 1, idx + CONTEXT); j++) keep.add(j);
    }
  });
  const out = [];
  let folded = 0;
  rows.forEach((row, idx) => {
    if (keep.has(idx)) {
      if (folded > 0) { out.push({ fold: folded }); folded = 0; }
      out.push({ row });
    } else folded++;
  });
  if (folded > 0) out.push({ fold: folded });
  return out;
}

function cellHtml(line, html, cls) {
  if (line === null) return `<div class="cell cell-void"><span class="lineno"></span><span class="linetext"></span></div>`;
  return `<div class="cell ${cls}"><span class="lineno">${line}</span><span class="linetext">${html || " "}</span></div>`;
}

function renderSplit(rows) {
  return visibleRows(rows).map((item) => {
    if (item.fold) return `<div class="fold-row">··· ${item.fold} unchanged line${item.fold === 1 ? "" : "s"} ···</div>`;
    const row = item.row;
    const anchor = row.type !== "same" ? " data-change" : "";
    let left, right;
    if (row.type === "same") {
      left = cellHtml(row.aLine, escapeHtml(row.aText), "");
      right = cellHtml(row.bLine, escapeHtml(row.bText), "");
    } else if (row.type === "del") {
      left = cellHtml(row.aLine, escapeHtml(row.aText), "cell-del");
      right = cellHtml(null, "", "");
    } else if (row.type === "add") {
      left = cellHtml(null, "", "");
      right = cellHtml(row.bLine, escapeHtml(row.bText), "cell-add");
    } else {
      left = cellHtml(row.aLine, partsHtml(row.aParts, "del"), "cell-change-a");
      right = cellHtml(row.bLine, partsHtml(row.bParts, "add"), "cell-change-b");
    }
    return `<div class="split-row"${anchor}>${left}${right}</div>`;
  }).join("");
}

function uniRow(line, sign, html, cls, anchor) {
  return `<div class="uni-row ${cls}"${anchor ? " data-change" : ""}><span class="lineno">${line ?? ""}</span><span class="sign">${sign}</span><span class="linetext">${html || " "}</span></div>`;
}

function renderUnified(rows) {
  return visibleRows(rows).map((item) => {
    if (item.fold) return `<div class="fold-row">··· ${item.fold} unchanged line${item.fold === 1 ? "" : "s"} ···</div>`;
    const row = item.row;
    if (row.type === "same") return uniRow(row.aLine, " ", escapeHtml(row.aText), "", false);
    if (row.type === "del") return uniRow(row.aLine, "−", escapeHtml(row.aText), "uni-del", true);
    if (row.type === "add") return uniRow(row.bLine, "+", escapeHtml(row.bText), "uni-add", true);
    return (
      uniRow(row.aLine, "−", partsHtml(row.aParts, "del"), "uni-change-del", true) +
      uniRow(row.bLine, "+", partsHtml(row.bParts, "add"), "uni-change-add", false)
    );
  }).join("");
}

function meta(text) {
  const lines = splitLines(text).length;
  return `${lines} line${lines === 1 ? "" : "s"} · ${text.length} chars`;
}

function render() {
  const a = els.textA.value;
  const b = els.textB.value;
  els.metaA.textContent = meta(a);
  els.metaB.textContent = meta(b);

  const { rows, stats } = diffLines(a, b, options());
  currentRows = rows;
  anchorCursor = -1;

  els.statAdded.textContent = `+${stats.added}`;
  els.statRemoved.textContent = `−${stats.removed}`;
  els.statChanged.textContent = `~${stats.changed}`;
  const bothEmpty = a === "" && b === "";
  els.statSimilarity.textContent = bothEmpty ? "—" : `${stats.similarity}%`;
  els.similarityFill.style.width = bothEmpty ? "0%" : `${stats.similarity}%`;

  const hasChanges = stats.added + stats.removed + stats.changed > 0;
  els.resultEmpty.hidden = !bothEmpty;
  els.resultIdentical.hidden = bothEmpty || hasChanges;
  els.result.innerHTML = bothEmpty || !hasChanges
    ? ""
    : view === "split" ? renderSplit(rows) : renderUnified(rows);
  changeAnchors = [...els.result.querySelectorAll("[data-change]")];

  for (const id of ["btn-copy", "btn-download"]) $(id).disabled = !hasChanges;
  $("btn-prev").disabled = changeAnchors.length === 0;
  $("btn-next").disabled = changeAnchors.length === 0;
}

let debounce = null;
function scheduleRender() {
  clearTimeout(debounce);
  debounce = setTimeout(render, 120);
}

// ---- view toggle ----
function setView(next) {
  view = next;
  els.viewSplit.classList.toggle("is-active", view === "split");
  els.viewUnified.classList.toggle("is-active", view === "unified");
  els.viewSplit.setAttribute("aria-pressed", String(view === "split"));
  els.viewUnified.setAttribute("aria-pressed", String(view === "unified"));
  render();
}
els.viewSplit.addEventListener("click", () => setView("split"));
els.viewUnified.addEventListener("click", () => setView("unified"));

// ---- inputs ----
for (const el of [els.textA, els.textB]) {
  el.addEventListener("input", scheduleRender);
  // Tab should indent, not leave the editor — people paste code here.
  el.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    event.preventDefault();
    const { selectionStart, selectionEnd, value } = el;
    el.value = value.slice(0, selectionStart) + "  " + value.slice(selectionEnd);
    el.selectionStart = el.selectionEnd = selectionStart + 2;
    scheduleRender();
  });
}
for (const el of [els.optWhitespace, els.optCase, els.optBlank, els.optContext]) {
  el.addEventListener("change", render);
}

// ---- file loading (picker + drag and drop) ----
function loadFile(file, textarea, nameInput) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    toast("That file is over 5 MB — diffthread is built for text you can read.");
    return;
  }
  file.text().then((text) => {
    if (text.includes("\u0000")) {
      toast(`“${file.name}” looks like a binary file, so it wasn't loaded.`);
      return;
    }
    textarea.value = text;
    nameInput.value = file.name;
    render();
    toast(`Loaded ${file.name}`);
  }).catch(() => toast("Couldn't read that file."));
}

function wireEditor(editor, textarea, nameInput, fileInput, openBtn) {
  openBtn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    loadFile(fileInput.files[0], textarea, nameInput);
    fileInput.value = "";
  });
  for (const eventName of ["dragenter", "dragover"]) {
    editor.addEventListener(eventName, (event) => {
      event.preventDefault();
      editor.classList.add("is-dragover");
    });
  }
  editor.addEventListener("dragleave", (event) => {
    if (!editor.contains(event.relatedTarget)) editor.classList.remove("is-dragover");
  });
  editor.addEventListener("drop", (event) => {
    event.preventDefault();
    editor.classList.remove("is-dragover");
    loadFile(event.dataTransfer.files[0], textarea, nameInput);
  });
}
wireEditor(els.editorA, els.textA, els.nameA, els.fileA, $("open-a"));
wireEditor(els.editorB, els.textB, els.nameB, els.fileB, $("open-b"));

// ---- toolbar actions ----
function loadSample() {
  els.textA.value = SAMPLE_A;
  els.textB.value = SAMPLE_B;
  els.nameA.value = "nginx.conf (old)";
  els.nameB.value = "nginx.conf (new)";
  render();
}
$("btn-sample").addEventListener("click", loadSample);
$("hero-sample").addEventListener("click", () => {
  loadSample();
  document.querySelector(".studio").scrollIntoView({ behavior: "smooth", block: "start" });
});
$("empty-sample").addEventListener("click", loadSample);

$("btn-swap").addEventListener("click", () => {
  [els.textA.value, els.textB.value] = [els.textB.value, els.textA.value];
  [els.nameA.value, els.nameB.value] = [els.nameB.value, els.nameA.value];
  render();
  toast("Sides swapped");
});

$("btn-clear").addEventListener("click", () => {
  els.textA.value = "";
  els.textB.value = "";
  els.nameA.value = "original";
  els.nameB.value = "changed";
  history.replaceState(null, "", location.pathname + location.search);
  render();
  els.textA.focus();
});

// ---- export ----
function patchText() {
  return toUnifiedPatch(currentRows, {
    aName: els.nameA.value.trim() || "original",
    bName: els.nameB.value.trim() || "changed",
  });
}

async function copyText(text, doneMessage) {
  try {
    await navigator.clipboard.writeText(text);
    toast(doneMessage);
  } catch {
    // Clipboard API needs a secure context; fall back to the old way.
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.style.position = "fixed";
    helper.style.opacity = "0";
    document.body.appendChild(helper);
    helper.select();
    const ok = typeof document.execCommand === "function" && document.execCommand("copy");
    helper.remove();
    toast(ok ? doneMessage : "Copy failed — your browser blocked it.");
  }
}

$("btn-copy").addEventListener("click", () => copyText(patchText(), "Unified patch copied"));

$("btn-download").addEventListener("click", () => {
  const blob = new Blob([patchText()], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "diffthread.diff";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("Downloaded diffthread.diff");
});

// ---- share link: both texts live in the URL fragment ----
function encodeState() {
  const state = {
    a: els.textA.value, b: els.textB.value,
    na: els.nameA.value, nb: els.nameB.value,
    view, opts: options(), context: els.optContext.checked,
  };
  const bytes = new TextEncoder().encode(JSON.stringify(state));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function decodeState(fragment) {
  const base64 = fragment.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

$("btn-share").addEventListener("click", () => {
  if (els.textA.value === "" && els.textB.value === "") {
    toast("Add some text first — there's nothing to share yet.");
    return;
  }
  const url = `${location.origin}${location.pathname}#d=${encodeState()}`;
  history.replaceState(null, "", url);
  copyText(url, url.length > 8000
    ? "Share link copied — it's long, some apps may trim it."
    : "Share link copied");
});

function restoreFromHash() {
  const match = location.hash.match(/^#d=(.+)$/);
  if (!match) return false;
  try {
    const state = decodeState(match[1]);
    els.textA.value = state.a ?? "";
    els.textB.value = state.b ?? "";
    els.nameA.value = state.na ?? "original";
    els.nameB.value = state.nb ?? "changed";
    els.optWhitespace.checked = Boolean(state.opts?.ignoreWhitespace);
    els.optCase.checked = Boolean(state.opts?.ignoreCase);
    els.optBlank.checked = Boolean(state.opts?.ignoreBlankLines);
    els.optContext.checked = Boolean(state.context);
    if (state.view === "unified") view = "unified";
    setView(view);
    return true;
  } catch {
    toast("That share link couldn't be read.");
    return false;
  }
}

// ---- jump between changes ----
function jump(direction) {
  if (changeAnchors.length === 0) return;
  anchorCursor = (anchorCursor + direction + changeAnchors.length) % changeAnchors.length;
  const target = changeAnchors[anchorCursor];
  target.scrollIntoView({ behavior: "smooth", block: "center" });
  target.classList.remove("row-flash");
  void target.offsetWidth; // restart the animation
  target.classList.add("row-flash");
}
$("btn-next").addEventListener("click", () => jump(1));
$("btn-prev").addEventListener("click", () => jump(-1));

if (!restoreFromHash()) render();
