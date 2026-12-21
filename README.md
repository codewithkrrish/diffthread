# diffthread

A text diff studio that runs entirely in your browser. Paste or drop two
versions of anything — a config, a draft, two API responses — and it shows
you the line changes side by side, with the exact words that moved
highlighted inside each changed line.

I kept needing this and kept landing on diff sites full of ads that wanted
me to upload my files to somebody's server. Config files and drafts are
exactly the things I don't want to upload. So this page has no server side
at all: the diff runs in your tab, and even the share link keeps both texts
in the URL fragment, which browsers never send anywhere.

## What it does

- **Split and unified views**, with line numbers on both sides
- **Word-level highlighting** inside changed lines, so a one-word edit in a
  long line doesn't light up the whole line
- **Ignore toggles** for whitespace, case, and blank lines
- **Changes-only mode** that folds long unchanged runs
- **Stats** — added / removed / changed lines and a similarity percentage
- **Copy a unified patch** or **download a `.diff` file** that `git apply`
  and `patch` understand
- **Share links** that carry both texts in the URL itself
- **Drag and drop** files onto either panel (or use the file picker);
  file names are editable and land in the patch header
- Jump between changes with Prev / Next
- Tab indents inside the editors instead of jumping focus away

Example: the built-in sample diffs an old nginx config against a new one.
You get `+2 added  −0 removed  ~6 changed` and lines like:

```diff
-  listen 8080;
+  listen 443 ssl;
-  root /var/www/old-site;
+  root /var/www/new-site;
```

with just `8080` → `443 ssl` and `old-site` → `new-site` highlighted in
the page itself.

## Run it

It's a static page with no build step and no dependencies:

```bash
git clone https://github.com/codewithkrrish/diffthread.git
cd diffthread
python3 -m http.server 8000
# open http://localhost:8000
```

Or just open `index.html` from any static host — GitHub Pages, Netlify, a
folder on your own server. (Opening the file directly with `file://` won't
work in some browsers because the page uses ES modules.)

## How it works

`src/diff.js` is the whole engine, dependency-free:

- Lines are matched with the Myers O(ND) algorithm — the same family git
  uses — after trimming the common prefix and suffix, which keeps it fast
  on the usual case of two similar texts.
- Runs of deletions followed by additions are paired up as "changed"
  lines, and each pair gets a second Myers pass over word tokens
  (Unicode-aware, so Hindi and accented text tokenise properly).
- `toUnifiedPatch()` renders the result as a standard unified diff with
  proper hunk headers.

`src/app.js` is only the page wiring; the engine doesn't know the DOM
exists, which is why the tests can import it directly.

## Tests

```bash
node --test
```

11 tests, including a property check that runs the Myers implementation
against a brute-force edit distance on 300 random inputs, plus unicode,
moved blocks, the ignore toggles, and patch hunk splitting.

## Limitations

- Very large inputs that share almost nothing (tens of thousands of lines,
  total rewrites) can take a moment. Myers is quick when texts are similar,
  which is the normal case for a diff.
- Binary files aren't diffed — dropping one gets you a polite refusal.
- Changed-line pairing is positional. In a heavily rewritten block, a
  deleted line may pair with an added line that isn't really its successor,
  so the word highlights there are a guide, not gospel.
- Share links get long with big texts, and anyone holding the link can read
  both sides. Don't share secrets through it.

## Project structure

```
diffthread/
├── index.html        the page
├── src/
│   ├── diff.js       Myers engine (lines + words) and patch export
│   ├── app.js        page wiring: editors, views, share links
│   └── style.css
└── tests/
    └── diff.test.mjs
```

## License

MIT — see [LICENSE](LICENSE).

Built by [Krrish](https://github.com/codewithkrrish) ·
[Instagram @espreesio](https://www.instagram.com/espreesio)
