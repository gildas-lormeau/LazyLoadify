/* global URL, setTimeout */

// Adapted from the fidelity harness of single-file-cli. A fixture is a directory: the cases need
// frames, images and scripts next to the page, served over http so that the extension sees ordinary
// requests and responses, which is what the rewriter hooks.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, normalize, extname } from "node:path";

// HTML is served without a charset on purpose: the legacy-encodings fixture declares its own in a
// meta element, and a charset in the header would win over it.
// A type missing here is served as application/octet-stream, which is not a 404 and is not caught as
// a miss: a stylesheet served that way is silently ignored. It happened while writing this harness,
// and the fixtures lost the spacer that puts their content below the fold.
const CONTENT_TYPES = {
	".html": "text/html",
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".svg": "image/svg+xml",
	".webm": "video/webm"
};

const IGNORED_MISS_PATTERNS = [/^\/favicon\.ico$/];

export { startServer };

async function startServer(rootDirectory) {
	// A page that failed to load renders identically to itself, with or without the extension: a
	// fixture with a broken path passes every check while testing nothing. Every miss is recorded so
	// that a check can refuse to conclude.
	const misses = [];
	// Every request, in order. A capture notes where this list stands when it starts and when it
	// begins to scroll; what was asked for between the two is what the page fetched on its own.
	const requests = [];
	const server = createServer(async (request, response) => {
		const url = new URL(request.url, "http://localhost");
		const pathname = decodeURIComponent(url.pathname);
		requests.push(pathname + url.search);
		const relativePath = normalize(pathname).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
		const path = pathname.endsWith("/") ? join(rootDirectory, relativePath, "index.html") : join(rootDirectory, relativePath);
		// ?delay=<ms> holds a response back: a slow script in <head> keeps the parser waiting while
		// the rest of the page arrives, which is when the browser starts fetching images ahead of it
		const delay = Number(url.searchParams.get("delay")) || 0;
		if (delay) {
			await new Promise(resolve => setTimeout(resolve, delay));
		}
		const contentType = CONTENT_TYPES[extname(path)];
		if (!contentType && !IGNORED_MISS_PATTERNS.some(pattern => pattern.test(pathname))) {
			misses.push(pathname + " (no content type for this extension)");
		}
		try {
			const content = await readFile(path);
			response.writeHead(200, {
				"content-type": contentType || "application/octet-stream",
				// a resource served from the cache sends no request, and a request that is not sent
				// reads as a resource the extension deferred
				"cache-control": "no-store"
			}).end(content);
		} catch {
			if (!IGNORED_MISS_PATTERNS.some(pattern => pattern.test(pathname))) {
				misses.push(pathname);
			}
			response.writeHead(404).end();
		}
	});
	await new Promise(resolve => server.listen(0, "localhost", resolve));
	return {
		url: "http://localhost:" + server.address().port + "/",
		misses,
		requests,
		close: () => new Promise(resolve => server.close(resolve))
	};
}
