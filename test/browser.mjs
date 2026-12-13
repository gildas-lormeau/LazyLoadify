/* global process, WebSocket, setTimeout, clearTimeout, fetch, createImageBitmap, OffscreenCanvas, requestAnimationFrame, scrollTo, innerHeight, document, URL */

// Firefox, driven over WebDriver BiDi, doing three jobs: loading a page and noting when it has
// settled, scrolling through it so that everything deferred gets loaded, and capturing and comparing
// screenshots. Adapted from the fidelity harness of single-file-cli, which drives Chromium over CDP;
// Firefox has no CDP any more, and BiDi can also install the extension as a temporary add-on.
// Node has WebSocket built in, so this needs no dependency.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FIREFOX_PATHS = [
	process.env.FIREFOX_PATH,
	"/Applications/Firefox.app/Contents/MacOS/firefox",
	"/usr/bin/firefox",
	"/usr/local/bin/firefox",
	"C:\\Program Files\\Mozilla Firefox\\firefox.exe"
];
const BAND_HEIGHT = 1000;
const VIEWPORT_WIDTH = 1200;
const VIEWPORT_HEIGHT = 900;
const LAUNCH_TIMEOUT = 30000;
const COMMAND_TIMEOUT = 60000;
// Waiting on the page has its own limits, so the expressions below always settle; only the
// connection can hang, and every command has a limit for that.
const SETTLED_EXPRESSION = `(async () => {
	await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 5000))]);
	await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
	// requests the page sends once it has rendered (native lazy loading decides after layout)
	await new Promise(resolve => setTimeout(resolve, 1000));
})()`;
const LOAD_TIMEOUT = 10000;

export { findFirefox, openFirefox, BAND_HEIGHT };

function findFirefox() {
	return FIREFOX_PATHS.find(path => path && existsSync(path));
}

async function openFirefox({ executablePath, extensionPath, headless = true }) {
	const profile = await mkdtemp(join(tmpdir(), "lazyloadify-firefox-"));
	const args = ["--remote-debugging-port", "0", "--profile", profile, "--no-remote", "about:blank"];
	const child = spawn(executablePath, headless ? ["-headless", ...args] : args, { stdio: ["ignore", "ignore", "pipe"] });
	let connection;
	try {
		connection = await connect(await waitForBiDiUrl(child) + "/session");
		await connection.send("session.new", { capabilities: {} });
		if (extensionPath) {
			await connection.send("webExtension.install", { extensionData: { type: "path", path: extensionPath } });
		}
	} catch (error) {
		child.kill();
		await rm(profile, { recursive: true, force: true });
		throw error;
	}
	const { contexts } = await connection.send("browsingContext.getTree", {});
	const comparisonContext = contexts[0].context;
	return { capture, compare, close };

	// Loads the page in a fresh user context (so nothing comes from another capture's cache), calls
	// onSettled once the page has settled without being scrolled, then scrolls to the bottom, waits for
	// every image and frame, and returns to the top for a full-page screenshot.
	async function capture(url, { onSettled = () => { } } = {}) {
		const { userContext } = await connection.send("browser.createUserContext", {});
		const { context } = await connection.send("browsingContext.create", { type: "tab", userContext });
		try {
			await connection.send("browsingContext.setViewport", { context, viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT } });
			await connection.send("browsingContext.navigate", { context, url, wait: "complete" });
			await evaluate(context, SETTLED_EXPRESSION);
			onSettled();
			const { loaded, expectations } = JSON.parse(await evaluate(context, "(" + scrollThroughPage.toString() + ")(" + LOAD_TIMEOUT + ")"));
			const { data } = await connection.send("browsingContext.captureScreenshot", { context, origin: "document" });
			return { screenshot: data, loaded, expectations };
		} finally {
			await connection.send("browsingContext.close", { context });
			await connection.send("browser.removeUserContext", { userContext });
		}
	}

	// the two screenshots and the band height go in, the count of pixels that differ comes out, per
	// band, so that a failure says where the two renderings parted company
	async function compare(firstImage, secondImage, bandHeight = BAND_HEIGHT) {
		const expression = "(" + compareInBrowser.toString() + ")(" +
			JSON.stringify(firstImage) + "," + JSON.stringify(secondImage) + "," + bandHeight + ")";
		return JSON.parse(await evaluate(comparisonContext, expression));
	}

	async function evaluate(context, expression) {
		const response = await connection.send("script.evaluate", { expression, target: { context }, awaitPromise: true });
		if (response.type == "exception") {
			throw new Error("evaluation failed in the page: " + response.exceptionDetails.text);
		}
		return response.result.value;
	}

	async function close() {
		await connection.send("browser.close", {}).catch(() => { });
		connection.close();
		if (child.exitCode === null) {
			await new Promise(resolve => {
				const timeout = setTimeout(() => { child.kill(); resolve(); }, 5000);
				child.once("exit", () => { clearTimeout(timeout); resolve(); });
			});
		}
		await rm(profile, { recursive: true, force: true });
	}
}

function waitForBiDiUrl(child) {
	return new Promise((resolve, reject) => {
		let output = "";
		const timeout = setTimeout(() => reject(new Error("Firefox did not open its BiDi endpoint:\n" + output)), LAUNCH_TIMEOUT);
		child.stderr.on("data", data => {
			output += data;
			const match = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(output);
			if (match) {
				clearTimeout(timeout);
				resolve(match[1]);
			}
		});
		child.once("exit", code => {
			clearTimeout(timeout);
			reject(new Error("Firefox exited with code " + code + ":\n" + output));
		});
	});
}

async function connect(url) {
	const socket = new WebSocket(url);
	await new Promise((resolve, reject) => {
		socket.onopen = resolve;
		socket.onerror = () => reject(new Error("cannot connect to " + url));
	});
	const pending = new Map();
	let lastId = 0;
	socket.onmessage = event => {
		const message = JSON.parse(event.data);
		const handlers = pending.get(message.id);
		if (handlers) {
			pending.delete(message.id);
			if (message.type == "error") {
				handlers.reject(new Error(handlers.method + ": " + message.error + ": " + message.message));
			} else {
				handlers.resolve(message.result);
			}
		}
	};
	return {
		send(method, params) {
			const id = ++lastId;
			return new Promise((resolve, reject) => {
				// a command with no limit waits for its answer for ever; with one, the failure names
				// the method that did not answer
				const timeout = setTimeout(() => {
					pending.delete(id);
					reject(new Error(method + " did not answer within " + COMMAND_TIMEOUT + " ms"));
				}, COMMAND_TIMEOUT);
				pending.set(id, {
					method,
					resolve: value => { clearTimeout(timeout); resolve(value); },
					reject: error => { clearTimeout(timeout); reject(error); }
				});
				socket.send(JSON.stringify({ id, method, params }));
			});
		},
		close() {
			socket.close();
		}
	};
}

// serialised into the page, so it stands alone: no imports, no closure over anything here
function scrollThroughPage(loadTimeout) {
	const HAVE_CURRENT_DATA = 2;
	return (async () => {
		const step = Math.max(100, Math.floor(innerHeight / 2));
		for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
			scrollTo(0, y);
			await nextFrames();
			await sleep(100);
		}
		const deadline = Date.now() + loadTimeout;
		while (!allLoaded() && Date.now() < deadline) {
			await sleep(100);
		}
		const loaded = allLoaded();
		scrollTo(0, 0);
		await nextFrames();
		await sleep(300);
		await nextFrames();
		return JSON.stringify({ loaded, expectations: collectExpectations() });

		// the top document and every frame whose document is readable and is the one its src names
		// (a deferred frame still shows its initial about:blank, which is complete and readable)
		function documents(doc = document) {
			const result = [doc];
			doc.querySelectorAll("iframe").forEach(frame => {
				const frameDocument = frameDocumentIfLoaded(frame);
				if (frameDocument) {
					result.push(...documents(frameDocument));
				}
			});
			return result;
		}

		function frameDocumentIfLoaded(frame) {
			try {
				const frameDocument = frame.contentDocument;
				if (frameDocument && frameDocument.readyState == "complete" && (!frame.hasAttribute("src") || frameDocument.URL == frame.src)) {
					return frameDocument;
				}
			} catch {
				// a frame showing a placeholder has an opaque origin: not loaded yet
			}
		}

		// a media element that never gets its data is one the extension broke: preload="auto" in the
		// fixtures makes every one of them load without being played
		function allLoaded(doc = document) {
			return doc.readyState == "complete" &&
				Array.from(doc.images).every(image => image.complete) &&
				Array.from(doc.querySelectorAll("video, audio")).every(media => media.readyState >= HAVE_CURRENT_DATA) &&
				Array.from(doc.querySelectorAll("iframe")).every(frame => {
					const frameDocument = frameDocumentIfLoaded(frame);
					return frameDocument && allLoaded(frameDocument);
				});
		}

		// what a fixture declares: data-expect="deferred" or "eager", data-resource naming the URL the
		// element loads (declared rather than read from src, which the extension rewrites)
		function collectExpectations() {
			return documents().flatMap(doc => Array.from(doc.querySelectorAll("[data-expect]")).map(element => {
				const url = new URL(element.dataset.resource, doc.baseURI);
				return { expect: element.dataset.expect, resource: url.pathname + url.search, id: element.id };
			}));
		}

		function nextFrames() {
			return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		}

		function sleep(delay) {
			return new Promise(resolve => setTimeout(resolve, delay));
		}
	})();
}

// serialised into the browser, so it stands alone: no imports, no closure over anything here
function compareInBrowser(firstImage, secondImage, bandHeight) {
	return (async () => {
		const [first, second] = await Promise.all([decode(firstImage), decode(secondImage)]);
		const width = Math.max(first.width, second.width);
		const height = Math.max(first.height, second.height);
		const [firstPixels, secondPixels] = [draw(first), draw(second)];
		const bands = [];
		let differing = 0;
		for (let top = 0; top < height; top += bandHeight) {
			const bottom = Math.min(top + bandHeight, height);
			let bandDiffering = 0;
			for (let offset = top * width * 4; offset < bottom * width * 4; offset += 4) {
				if (firstPixels[offset] != secondPixels[offset] ||
					firstPixels[offset + 1] != secondPixels[offset + 1] ||
					firstPixels[offset + 2] != secondPixels[offset + 2] ||
					firstPixels[offset + 3] != secondPixels[offset + 3]) {
					bandDiffering++;
				}
			}
			differing += bandDiffering;
			bands.push({ top, bottom, differing: bandDiffering, total: (bottom - top) * width });
		}
		return JSON.stringify({
			width,
			height,
			differing,
			total: width * height,
			sizeMatches: first.width == second.width && first.height == second.height,
			sizes: [first.width + "x" + first.height, second.width + "x" + second.height],
			bands
		});

		async function decode(data) {
			const response = await fetch("data:image/png;base64," + data);
			return createImageBitmap(await response.blob());
		}

		// both images are drawn on a canvas of the union size, so a shorter image leaves transparent
		// rows where the other has content, and those rows count as differing
		function draw(image) {
			const canvas = new OffscreenCanvas(width, height);
			const context = canvas.getContext("2d", { willReadFrequently: true });
			context.drawImage(image, 0, 0);
			return context.getImageData(0, 0, width, height).data;
		}
	})();
}
