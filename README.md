# LazyLoadify

LazyLoadify is a Firefox extension that saves bandwidth. It makes the browser load images and frames only when they are about to be displayed. Video and audio below the fold wait as well.

# Is it useful?

Most large sites already lazy-load their images. On news sites, shops or Wikipedia, LazyLoadify changes almost nothing.

Many other pages load everything at once. It is often the case of blogs, personal sites, project pages, forums and galleries. On the pages linked from the first three pages of Hacker News, 39 of the 68 pages with images did not lazy-load any of them. On 78 of these pages, LazyLoadify cut the images loaded before the first scroll from 110 MB to 77 MB. Ten pages saved 1 MB or more, such as a GitHub project page that went from 11.7 MB to 1.9 MB. Most pages saved little, because they had few images.

# How it works

LazyLoadify uses three mechanisms.

 - The pages are rewritten while they are downloaded. Every `<img>` and `<iframe>` tag without a `loading` attribute gets `loading=LAZY`. The browser then defers them like any natively lazy element. Every `<video>` and `<audio>` tag without `preload` or `autoplay` gets `preload=NONE`, so the browser downloads nothing until the element is displayed. This part relies on `webRequest.filterResponseData`, which only Firefox provides.
 - A script runs in each page before the page's own scripts. It makes lazy the images that scripts create, and the markup that `document.write` writes.
 - A content script removes `preload=NONE` when the video or audio is displayed. It also handles what the rewriting cannot see, such as media created by scripts: it replaces their source with a placeholder until they are displayed.

LazyLoadify tries not to break pages.

 - Tags that already have a `loading` attribute are left alone.
 - The attribute is written in capitals. The browser treats `LAZY` like `lazy`. However, scripts looking for `img[loading="lazy"]` to load their own images do not take the extension's images for theirs.
 - Images that a script loads without displaying them, such as preloads, are loaded at once.
 - Frames created by scripts are not deferred. Captcha, payment and ad scripts often talk to such frames, sometimes hidden ones.
 - Hidden frames written in the HTML are loaded once the page has loaded. They would never be displayed, so they would never load otherwise.

# Limitations

 - LazyLoadify works only in Firefox. The script that runs in pages needs Firefox 128 or later. Older versions only get the rewriting and the content script.
 - Images inserted with `innerHTML` are handled by the content script only. It cannot always stop their download in time.

# Install

LazyLoadify is not published on addons.mozilla.org at the moment. To try it, run `sh build-extension.sh`, open `about:debugging#/runtime/this-firefox` in Firefox, click "Load Temporary Add-on…" and select the zip file.

# Development

See [test/README.md](test/README.md). `npm test` runs the unit tests of the rewriter and the fidelity tests in Firefox. `npm run lint` checks the code.
