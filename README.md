# LazyLoadify

LazyLoadify is useful when you are surfing the web and want to save bandwidth. It will force the browser to lazily load image, frame, video and audio resources. These resources will only be loaded if they are displayed.

# Install

 - Firefox: https://addons.mozilla.org/firefox/addon/lazyloadify/

# How it works

 - `rewriter.js` and `background.js` add `loading=lazy` to the `<img>` and `<iframe>` tags of every page and frame as it is downloaded, so the browser lazy-loads them natively and never fetches them early (Firefox only: it relies on `webRequest.filterResponseData`). Tags that already have a `loading` attribute are left alone.
 - `hooks.js` runs in the page's own world, before the page's scripts, and handles what scripts create: it sets `loading=lazy` on an image or frame in the `src`/`srcset` setters and `setAttribute`, before the native ones run, and passes what `document.write` writes through the same rewriter. An image still outside the document once the script has run (a preload, an image decoded before insertion) is made eager again, and so is any lazy image a script calls `decode()` on, since Firefox rejects `decode()` on a lazy image.
 - `index.js`, a content script, handles the rest, such as video and audio: it replaces the source of hidden elements with a placeholder and restores it when they are displayed. It skips elements that have a `loading` attribute.

# Development

See [test/README.md](test/README.md). `npm test` runs the unit tests of the rewriter and the fidelity tests in Firefox; `./build-extension.sh` builds the zip.
