// The rewriter adds loading=LAZY to <img> and <iframe> start tags that have no loading attribute, and
// leaves comments, end tags, doctypes and raw-text content (script, style, textarea...) alone. It
// buffers start tags only, from "<" to ">"; everything else is passed on as it arrives.
//
// The capitals are deliberate. The browser reads the attribute without regard to case, but the
// [loading="lazy"] selector compares its value as written, and a widely copied fallback snippet
// selects img[loading="lazy"] and sets each one's src from its data-src: on asahi.com it turned every
// icon the rewriter had made lazy into src="undefined". LAZY also tells the extension's own marks
// from the page's.
//
// Video and audio get preload=NONE instead, unless they have a preload or autoplay attribute: the
// browser then fetches nothing until the content script removes it, when the element is displayed.
// In capitals for the same reasons as LAZY.
//
// It reads units and never decodes them: bytes of a response (Uint8Array), where any encoding in which
// "<" and ASCII letters are only ever themselves (UTF-8, windows-125x, Shift_JIS, GBK, EUC-*) passes
// through untouched, or UTF-16 code units of a string written by document.write (Uint16Array), where a
// lone surrogate survives. Only ASCII values are compared.
//
// It receives the response in chunks of any size, so every case is checked whole, split at every
// unit, and split at every pair of units: a tag cut in two must come out as if it never was.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

// Loaded as the background page and the page's world load it: a classic script. In the page's world
// its top-level declarations would share one scope with the page's scripts, and a page declaring the
// same name would fail to run, so it defines one property of the global object and nothing else, and
// hooks.js deletes it.
const context = {};
runInNewContext(await readFile(new URL("../rewriter.js", import.meta.url), "utf8"), context);
assert.deepEqual(Object.keys(context), ["createTagRewriter"], "rewriter.js defines more than createTagRewriter");
const { createTagRewriter } = context;

const encode = text => new TextEncoder().encode(text);

function rewrite(input, splits = []) {
	const bytes = typeof input == "string" ? encode(input) : input;
	const rewriter = createTagRewriter();
	const parts = [];
	let previous = 0;
	for (const split of [...splits, bytes.length]) {
		parts.push(rewriter.push(bytes.subarray(previous, split)));
		previous = split;
	}
	parts.push(rewriter.flush());
	return Buffer.concat(parts.map(part => Buffer.from(part)));
}

const CASES = [
	["adds the attribute", "<img src=a.png>", "<img loading=LAZY src=a.png>"],
	["ignores case", "<IMG SRC=a.png>", "<IMG loading=LAZY SRC=a.png>"],
	["handles a slash as separator", "<img/src=a.png>", "<img loading=LAZY/src=a.png>"],
	["keeps loading=eager", "<img src=a.png loading=eager>", "<img src=a.png loading=eager>"],
	["keeps any loading attribute", "<img src=a.png LOADING='lazy'>", "<img src=a.png LOADING='lazy'>"],
	["keeps the page's own loading=lazy", "<img loading=lazy src=a.png>", "<img loading=lazy src=a.png>"],
	["reads quoted values", "<img alt='loading=eager > here' src=a>", "<img loading=LAZY alt='loading=eager > here' src=a>"],
	["does not take data-loading for loading", "<img alt=\"x>y\" data-loading=1>", "<img loading=LAZY alt=\"x>y\" data-loading=1>"],
	["handles frames", "<iframe src=f></iframe>", "<iframe loading=LAZY src=f></iframe>"],
	["skips frame content", "<iframe src=f><img src=x></iframe><img src=y>", "<iframe loading=LAZY src=f><img src=x></iframe><img loading=LAZY src=y>"],
	["matches whole tag names", "<imgx src=a><image src=b>", "<imgx src=a><image src=b>"],
	["skips comments", "<!-- <img src=a> --><img src=b>", "<!-- <img src=a> --><img loading=LAZY src=b>"],
	// "<!-->" is an empty comment for the HTML parser; read as an open one, what follows is left as is
	["leaves what follows an abrupt comment untouched", "<!--> <img src=a>", "<!--> <img src=a>"],
	["skips the doctype", "<!DOCTYPE html><img src=a>", "<!DOCTYPE html><img loading=LAZY src=a>"],
	["skips scripts", "<script>var s = '<img src=a>'; if (a<b) {}</script><img src=b>", "<script>var s = '<img src=a>'; if (a<b) {}</script><img loading=LAZY src=b>"],
	["ends scripts at their end tag only", "<SCRIPT>x='</scr'+'ipt>'; '<img src=a>'</SCRIPT ><img src=b>", "<SCRIPT>x='</scr'+'ipt>'; '<img src=a>'</SCRIPT ><img loading=LAZY src=b>"],
	["skips styles", "<style>a::before{content:'<img src=a>'}</style><img src=b>", "<style>a::before{content:'<img src=a>'}</style><img loading=LAZY src=b>"],
	["skips textareas", "<textarea><img src=a></textarea>", "<textarea><img src=a></textarea>"],
	["tells text from tags", "a < b <<img src=a> 3<4", "a < b <<img loading=LAZY src=a> 3<4"],
	["skips end tags", "</img src=a><img src=b>", "</img src=a><img loading=LAZY src=b>"],
	["skips attribute values", "<p title='<img src=a>'>", "<p title='<img src=a>'>"],
	["flushes a truncated tag unchanged", "<img src=a", "<img src=a"],
	["keeps non-ASCII text", "é<img src=a>ü", "é<img loading=LAZY src=a>ü"],
	["holds media back", "<video src=a></video><AUDIO controls src=b></AUDIO>", "<video preload=NONE src=a></video><AUDIO preload=NONE controls src=b></AUDIO>"],
	["holds back a video with sources", "<video><source src=a></video>", "<video preload=NONE><source src=a></video>"],
	["keeps the page's own preload", "<video preload=auto src=a>", "<video preload=auto src=a>"],
	["keeps autoplay media", "<video muted autoplay src=a>", "<video muted autoplay src=a>"]
];

for (const [name, input, expected] of CASES) {
	test(name, () => {
		const expectedBytes = Buffer.from(encode(expected));
		const length = encode(input).length;
		assert.deepEqual(rewrite(input), expectedBytes);
		for (let first = 0; first <= length; first++) {
			for (let second = first; second <= length; second++) {
				assert.deepEqual(rewrite(input, [first, second]), expectedBytes, `split at ${first} and ${second}`);
			}
		}
	});
}

test("gives the same result byte by byte", () => {
	const document = CASES.map(([, input]) => input).filter(input => !input.endsWith("<img src=a")).join("\n<p>text</p>\n");
	const length = encode(document).length;
	assert.deepEqual(rewrite(document, Array.from({ length }, (_, index) => index)), rewrite(document));
});

test("leaves bytes of other encodings untouched", () => {
	// Shift_JIS "あ", then a tag, then bytes that are no valid UTF-8, and a 0x5C trail byte
	const input = Uint8Array.from([0x82, 0xa0, ...encode("<img src=a>"), 0xe9, 0x81, 0x5c]);
	const expected = Buffer.from([0x82, 0xa0, ...encode("<img loading=LAZY src=a>"), 0xe9, 0x81, 0x5c]);
	assert.deepEqual(rewrite(input, [1]), expected);
	assert.deepEqual(rewrite(input, [3]), expected);
});

test("streams a tag longer than its buffer unchanged", () => {
	const input = "<img src=\"data:image/png;base64," + "A".repeat(100000) + "\"><img src=b>";
	const expected = input.replace("<img src=b>", "<img loading=LAZY src=b>");
	assert.equal(rewrite(input, [10, 50000, 70000]).toString(), expected);
});

// the page-world hook rewrites strings (document.write), as UTF-16 code units
function rewriteString(text, splits = []) {
	// by index: Uint16Array.from(text) would iterate by code point and drop half of every surrogate pair
	const units = Uint16Array.from({ length: text.length }, (_, index) => text.charCodeAt(index));
	const rewriter = createTagRewriter(Uint16Array);
	let result = "", previous = 0;
	for (const split of [...splits, units.length]) {
		result += String.fromCharCode(...rewriter.push(units.subarray(previous, split)));
		previous = split;
	}
	return result + String.fromCharCode(...rewriter.flush());
}

test("rewrites strings as UTF-16 code units", () => {
	// a lone surrogate would not survive a round trip through UTF-8, and Ā (U+0100) is the first
	// code unit that does not fit in a byte
	const input = "\ud83d<p>😀 Ā<img src=a>\udc00<IFRAME src=b></IFRAME><img loading=eager src=c>";
	const expected = "\ud83d<p>😀 Ā<img loading=LAZY src=a>\udc00<IFRAME loading=LAZY src=b></IFRAME><img loading=eager src=c>";
	assert.equal(rewriteString(input), expected);
	for (let split = 0; split <= input.length; split++) {
		assert.equal(rewriteString(input, [split]), expected, `split at ${split}`);
	}
});

test("does not take a code unit above 0xFF for an ASCII letter", () => {
	// 0x0149 | 0x20 is 0x0169: a test on the low byte only would read "<ŉ" as a start tag
	assert.equal(rewriteString("<ŉmg src=a>"), "<ŉmg src=a>");
});
