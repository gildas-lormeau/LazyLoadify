# LazyLoadify

LazyLoadify is useful when you are surfing the web and want to save bandwidth. It will force the browser to lazily load image, frame, video and audio resources. These resources will only be loaded if they are displayed.

# Install

 - Firefox: https://addons.mozilla.org/firefox/addon/lazyloadify/

# How it works

 - `rewriter.js` and `background.js` add `loading=LAZY` to the `<img>` and `<iframe>` tags of every page and frame as it is downloaded, so the browser lazy-loads them natively and never fetches them early (Firefox only: it relies on `webRequest.filterResponseData`). Tags that already have a `loading` attribute are left alone. The capitals are on purpose: the browser treats `LAZY` as `lazy`, but scripts that select `img[loading="lazy"]` to load their own images do not take the extension's images for theirs.
 - `hooks.js` runs in the page's own world, before the page's scripts, and handles the images scripts create: it sets `loading=LAZY` in the `src`/`srcset` setters and `setAttribute`, before the native ones run, and passes what `document.write` writes through the same rewriter. An image still outside the document once the script has run (a preload, an image decoded before insertion) is made eager again, and so is any lazy image a script calls `decode()` on, since Firefox rejects `decode()` on a lazy image. Frames created by scripts are not made lazy: captcha, payment and ad scripts talk to their frames, often hidden ones.
 - `index.js`, a content script, handles the rest, such as video and audio: it replaces the `http(s)` source of hidden elements with a placeholder and restores it when they are displayed. It skips elements that have a `loading` attribute, frames that are not displayed or have no size, and elements out of reach of scrolling. Once the page has loaded, it makes eager again the frames the rewriter made lazy that are not displayed, since those would never load.

# Development

See [test/README.md](test/README.md). `npm test` runs the unit tests of the rewriter and the fidelity tests in Firefox; `./build-extension.sh` builds the zip.
