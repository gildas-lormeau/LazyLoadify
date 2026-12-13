/* global browser, createTagRewriter */
"use strict";

browser.webRequest.onHeadersReceived.addListener(details => {
	if (!isRewritableHtml(details.responseHeaders)) {
		return;
	}
	const filter = browser.webRequest.filterResponseData(details.requestId);
	const rewriter = createTagRewriter();
	let firstChunk = true, bypass = false;
	filter.ondata = event => {
		const bytes = new Uint8Array(event.data);
		if (firstChunk) {
			firstChunk = false;
			bypass = hasUtf16Bom(bytes);
		}
		write(bypass ? bytes : rewriter.push(bytes));
	};
	filter.onstop = () => {
		if (!bypass) {
			write(rewriter.flush());
		}
		filter.close();
	};

	function write(bytes) {
		if (bytes.length) {
			filter.write(bytes);
		}
	}
}, { urls: ["<all_urls>"], types: ["main_frame", "sub_frame"] }, ["blocking", "responseHeaders"]);

function isRewritableHtml(headers) {
	const contentType = (headers.find(header => header.name.toLowerCase() == "content-type") || {}).value || "";
	return /^\s*text\/html/i.test(contentType) && !/charset\s*=\s*"?utf-16/i.test(contentType);
}

function hasUtf16Bom(bytes) {
	return bytes.length >= 2 && ((bytes[0] == 0xfe && bytes[1] == 0xff) || (bytes[0] == 0xff && bytes[1] == 0xfe));
}
