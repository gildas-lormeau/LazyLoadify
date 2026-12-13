# Tests

```
npm test                 # both suites
npm run test:unit        # the rewriter, in Node
npm run test:fidelity    # the extension, in Firefox
```

The fidelity suite needs Firefox. It looks in the usual places; `FIREFOX_PATH` names another one.
It drives Firefox over WebDriver BiDi and installs the extension as a temporary add-on, so it
needs nothing else: no dependency, no `web-ext`. The harness is adapted from the fidelity harness
of single-file-cli.

## What the fidelity suite checks

Each directory of `pages/` with an `index.html` is a fixture. The page is captured twice in a
Firefox without the extension and once in a Firefox with it. A capture loads the page in a fresh
container, notes every request the server receives until the page has settled, scrolls to the
bottom, waits for every image and frame, and takes a screenshot of the whole page. Then:

- **What is deferred is not fetched before scrolling.** Elements declare what they load and what is
  expected of it: `data-expect="deferred"` or `"eager"`, and `data-resource`, the URL. The URL is
  declared rather than read from `src`, which the extension rewrites.
- **Nothing is fetched twice.** A download cut short and started again costs more than no extension.
- **The page renders as it does without the extension**, once everything is loaded, compared
  band by band against the difference between the two captures without it.

## Rules, and what they cost to learn

1. **A check must be able to fail.** Without the extension, everything a fixture expects to be
   deferred must be fetched before scrolling, or the browser defers it on its own and the check
   passes whatever the extension does. The suite asserts it.
2. **A fixture that fails to load proves nothing.** The server records every 404 and every file it
   has no content type for, and the checks refuse to conclude when there is one. A stylesheet served
   as `application/octet-stream` is ignored without an error: it happened while writing this
   harness, the spacers lost their height, and every image was "in the viewport".
3. **Nothing comes from a cache.** The server sends `no-store` and each capture has its own
   container: a resource served from a cache sends no request, which reads as a deferred resource.
4. **A known limitation is recorded, not hidden.** A fixture with
   `<meta name="known-issue" content="...">` runs and reports as a todo: the run says what fails
   without failing.

## Confirming that a check can fail

`LAZYLOADIFY_EXTENSION` points the suite at another copy of the extension. Break the copy, run the
fixture, watch it fail. Each of these was done when the suite was written:

| Broken copy | Fixture that fails |
|---|---|
| the rewriter adds nothing | `below-the-fold`, `blocking-script`, `raw-text` |
| the content script skips only `loading="lazy"` | `eager-attribute` (fetched twice) |
| the rewriter does not skip `<textarea>` content | `raw-text` (pixels) |
| the response is decoded and re-encoded as UTF-8 | `legacy-encodings` (pixels) |
| no hooks in the page's world | `script-created`, `document-write`, `image-preload` |
| the hooks leave detached images lazy | `image-preload` (a preload is never fetched) |
| `decode()` is not hooked | `image-preload` (a decoded image is rejected) |
| `document.write` rewritten with a regular expression | `document-write` (pixels: a script string changed) |
| the content script starts its countdown while the page is parsed | `slow-parser` |
| the content script never removes `preload=NONE` | `video-source` (the videos never load) |
| the code of a4af814 (no `preload=NONE`) | `video-source` (fetched before scrolling) |
| the code of aca3970 (lowercase `loading=lazy`, lazy script-created frames, every source replaced) | `native-lazy-snippet` (a request for `undefined`), `hidden-frames` (frames never loaded), `blob-image` (pixels: a broken image) |

`eager-attribute` passed against the broken content script at first: the image was complete before
the content script replaced it, and restoring it was answered from memory. Its image is now served
late, which is the case the fix is about.

## The fixtures

| Fixture | What it holds |
|---|---|
| `below-the-fold/` | Images (sized and not), a picture and a frame far below the viewport. |
| `blocking-script/` | The same behind a slow script in `<head>`: the browser fetches images before the elements exist, which a content script cannot prevent. |
| `eager-attribute/` | `loading="eager"` is respected; the content script used to fetch such an image twice. |
| `raw-text/` | `<img>` written in a textarea, a script, an attribute, a comment and a CSS string, all displayed. |
| `legacy-encodings/` | A windows-1252 page and a Shift_JIS frame (with 0x5C trail bytes), both displayed. |
| `script-created/` | Images and a frame created by scripts (`src` then insertion, insertion then `src`, `setAttribute`). Firefox fetches an image when its `src` is set, before the content script can see it; the hooks set `loading=lazy` in the setter. |
| `document-write/` | Images written by `document.write`, which the content script used to race; the hooks rewrite what is written. Also a script string and non-ASCII text, displayed. |
| `image-preload/` | Images a script loads outside the document (`new Image()`, never inserted, decoded before insertion) must still load, and `decode()` must work on an image the rewriter made lazy. Each displays its size once loaded. |
| `slow-parser/` | Videos on both sides of a 3.5 s parser pause: the content script used to stop observing 2.5 s after the last element it handled, mid-parse. |
| `video-source/` | Videos below the fold, with `<source>` children or a `src`. The rewriter writes `preload=NONE` and the content script removes it when they are displayed; a placeholder could not stop a source already chosen. |
| `native-lazy-snippet/` | The widely copied `img[loading="lazy"]` fallback script, which sets `src` from `data-src`; the extension's own mark must not match it (asahi.com lost its icons). |
| `hidden-frames/` | Frames kept out of sight (`display:none`, no size, far off-screen), created by a script or written in the HTML; each must load and say it is ready (issue #1, empty ad slots on mirror.co.uk). |
| `blob-image/` | A `blob:` image added with `innerHTML` and released once loaded; replacing it with a placeholder broke it for good. |

The pages in `legacy-encodings/` are not UTF-8: edit them with an editor that keeps their encoding.
