// For every fixture: does the extension defer what it should, fetch nothing twice, and leave the page,
// once everything has been scrolled into view, exactly as it renders without the extension?
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./server.mjs";
import { findFirefox, openFirefox } from "./browser.mjs";

const TEST_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const PAGES_DIRECTORY = join(TEST_DIRECTORY, "pages");
// LAZYLOADIFY_EXTENSION points the checks at another copy of the extension: confirming that a check
// can fail means breaking the code it guards, and doing that on a copy leaves the work tree alone
const EXTENSION_DIRECTORY = process.env.LAZYLOADIFY_EXTENSION || join(TEST_DIRECTORY, "..");
const firefoxPath = findFirefox();
const fixtures = await Promise.all((await readdir(PAGES_DIRECTORY))
	.filter(name => existsSync(join(PAGES_DIRECTORY, name, "index.html")))
	.map(async name => {
		// a fixture can record a limitation that is known and not fixed: it still runs, and reports,
		// as a todo, so the run says what fails without failing
		const page = await readFile(join(PAGES_DIRECTORY, name, "index.html"), "latin1");
		const knownIssue = /<meta name="known-issue" content="([^"]*)">/.exec(page);
		return { name, knownIssue: knownIssue && knownIssue[1] };
	}));

let server, control, extended;

before(async () => {
	if (!firefoxPath) {
		return;
	}
	server = await startServer(PAGES_DIRECTORY);
	// two browsers rather than one with the extension switched on and off: an installed extension
	// applies to every tab, and a control that might have it is no control
	[control, extended] = await Promise.all([
		openFirefox({ executablePath: firefoxPath }),
		openFirefox({ executablePath: firefoxPath, extensionPath: EXTENSION_DIRECTORY })
	]);
});

after(async () => {
	await Promise.all([control?.close(), extended?.close(), server?.close()]);
});

for (const { name: fixture, knownIssue } of fixtures) {
	test(fixture, { skip: !firefoxPath && "Firefox not found: set FIREFOX_PATH", todo: knownIssue || false }, async () => {
		const url = server.url + fixture + "/";
		const first = await captureWithRequests(control, url);
		const second = await captureWithRequests(control, url);
		const withExtension = await captureWithRequests(extended, url);

		assert.deepEqual(server.misses, [], "requests the server could not answer: the fixture is broken and proves nothing");
		for (const [name, capture] of [["control", first], ["control (second)", second], ["extension", withExtension]]) {
			assert.ok(capture.loaded, `${name}: some image or frame was still not loaded after scrolling through the page`);
		}
		assert.ok(withExtension.expectations.length, "the fixture declares no expectation");

		// A check must be able to fail. Without the extension, everything expected to be deferred has
		// to be fetched before scrolling; otherwise the browser defers it on its own (too close to the
		// viewport, already lazy) and its check passes whatever the extension does.
		for (const { expect, resource } of first.expectations) {
			if (expect == "deferred") {
				assert.ok(first.beforeScrolling.includes(resource), `${resource} is not fetched before scrolling even without the extension`);
			}
		}

		for (const { expect, resource, id } of withExtension.expectations) {
			const name = `${resource}${id ? " (#" + id + ")" : ""}`;
			if (expect == "deferred") {
				assert.ok(!withExtension.beforeScrolling.includes(resource), `${name} was fetched before scrolling, with: ${withExtension.beforeScrolling.join(" ")}`);
			} else if (expect == "eager") {
				assert.ok(withExtension.beforeScrolling.includes(resource), `${name} was not fetched before scrolling`);
			} else {
				assert.fail(`unknown expectation "${expect}" on ${name}`);
			}
			// a download cut short and started again later costs more than no extension at all
			const count = withExtension.allRequests.filter(request => request == resource).length;
			assert.equal(count, 1, `${name} was fetched ${count} times`);
		}

		// The page with the extension, once everything is loaded, must render as the page without it.
		// The floor is how much the page differs from itself; it is measured, never assumed.
		const floor = await control.compare(first.screenshot, second.screenshot);
		const result = await control.compare(first.screenshot, withExtension.screenshot);
		assert.ok(floor.sizeMatches, "the page does not render at the same size twice without the extension");
		assert.ok(result.sizeMatches, `the page renders at ${result.sizes[1]} with the extension, at ${result.sizes[0]} without it`);
		const differingBands = result.bands.filter((band, index) => band.differing > floor.bands[index].differing);
		assert.deepEqual(differingBands.map(band => `rows ${band.top}-${band.bottom}: ${band.differing} pixels differ`), [],
			"the page renders differently with the extension");
	});
}

async function captureWithRequests(browser, url) {
	const start = server.requests.length;
	let settled;
	const capture = await browser.capture(url, { onSettled: () => settled = server.requests.length });
	return {
		...capture,
		beforeScrolling: server.requests.slice(start, settled),
		allRequests: server.requests.slice(start)
	};
}
