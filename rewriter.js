globalThis.createTagRewriter = (() => {
	"use strict";

	const LT = 0x3c, GT = 0x3e, SLASH = 0x2f, BANG = 0x21, QMARK = 0x3f, DASH = 0x2d;
	const DQUOTE = 0x22, SQUOTE = 0x27, EQUALS = 0x3d;
	const LAZY_LOADING = { units: toUnits(" loading=LAZY"), unlessAttributes: ["loading"] };
	const NO_PRELOAD = { units: toUnits(" preload=NONE"), unlessAttributes: ["preload", "autoplay"] };
	const MARKS = new Map([["img", LAZY_LOADING], ["iframe", LAZY_LOADING], ["video", NO_PRELOAD], ["audio", NO_PRELOAD]]);
	const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title", "xmp", "noscript", "noembed", "noframes", "iframe", "plaintext"]);
	const MAX_TAG_LENGTH = 64 * 1024;

	return createTagRewriter;

	function createTagRewriter(UnitArray = Uint8Array) {
		let state = "text";
		let tag = [];
		let streaming = false;
		let quote = 0, afterEquals = false;
		let dashes = 0, markupLength = 0;
		let rawEndTag = "", rawMatched = 0;

		return { push, flush };

		function push(units) {
			const out = [];
			let start = 0;
			for (let i = 0; i < units.length; i++) {
				const unit = units[i];
				switch (state) {
					case "text":
						if (unit == LT) {
							out.push(units.subarray(start, i));
							tag = [LT];
							state = "tagOpen";
							start = i + 1;
						}
						break;
					case "tagOpen":
						if (isAsciiLetter(unit)) {
							tag.push(unit);
							state = "startTag"; streaming = false; quote = 0; afterEquals = false;
							start = i + 1;
						} else {
							out.push(UnitArray.from(tag));
							tag = [];
							start = i;
							if (unit == LT) {
								tag = [LT]; start = i + 1;
							} else if (unit == BANG) {
								state = "markupOpen"; markupLength = 0;
							} else if (unit == SLASH || unit == QMARK) {
								state = "bogus";
							} else {
								state = "text";
							}
						}
						break;
					case "markupOpen":
						markupLength++;
						if (unit == DASH && markupLength == 2) {
							state = "comment"; dashes = 0;
						} else if (unit != DASH) {
							state = unit == GT ? "text" : "bogus";
						}
						break;
					case "comment":
						if (unit == GT && dashes >= 2) state = "text";
						dashes = unit == DASH ? dashes + 1 : 0;
						break;
					case "bogus":
						if (unit == GT) state = "text";
						break;
					case "raw":
						if (lower(unit) == rawEndTag.charCodeAt(rawMatched)) {
							if (++rawMatched == rawEndTag.length) state = "bogus";
						} else {
							rawMatched = unit == LT ? 1 : 0;
						}
						break;
					case "startTag":
						if (!streaming) tag.push(unit);
						if (quote) {
							if (unit == quote) quote = 0;
						} else if ((unit == DQUOTE || unit == SQUOTE) && afterEquals) {
							quote = unit;
						} else if (unit == GT) {
							if (!streaming) {
								endStartTag(out);
								start = i + 1;
							} else {
								state = "text";
							}
							break;
						}
						if (!quote && !isSpace(unit)) afterEquals = unit == EQUALS;
						if (!streaming && tag.length > MAX_TAG_LENGTH) {
							out.push(UnitArray.from(tag));
							tag = [];
							streaming = true;
							start = i + 1;
						}
						break;
				}
			}
			const buffering = state == "tagOpen" || (state == "startTag" && !streaming);
			if (!buffering) out.push(units.subarray(start));
			return concat(out);
		}

		function endStartTag(out) {
			const text = fromCharCodes(tag);
			const name = /^<([a-zA-Z][^\s/>]*)/.exec(text)[1];
			const lowerName = name.toLowerCase();
			const nameEnd = name.length + 1;
			const mark = MARKS.get(lowerName);
			const names = mark && attributeNames(text, nameEnd);
			if (mark && !mark.unlessAttributes.some(name => names.has(name))) {
				out.push(UnitArray.from(tag.slice(0, nameEnd)), UnitArray.from(mark.units), UnitArray.from(tag.slice(nameEnd)));
			} else {
				out.push(UnitArray.from(tag));
			}
			tag = [];
			if (RAW_TEXT_TAGS.has(lowerName)) {
				state = "raw"; rawEndTag = "</" + lowerName; rawMatched = 0;
			} else {
				state = "text";
			}
		}

		function flush() {
			const rest = UnitArray.from(tag);
			tag = [];
			return rest;
		}

		function concat(chunks) {
			let length = 0;
			for (const chunk of chunks) length += chunk.length;
			const result = new UnitArray(length);
			let offset = 0;
			for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
			return result;
		}
	}

	function toUnits(text) {
		return Array.from(text, character => character.charCodeAt(0));
	}

	function attributeNames(text, from) {
		const names = new Set();
		const re = /[\s/]*([^\s/>"'=][^\s/>=]*)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*))?/y;
		re.lastIndex = from;
		let match;
		while ((match = re.exec(text))) names.add(match[1].toLowerCase());
		return names;
	}

	function isAsciiLetter(unit) {
		const lowerCase = unit | 0x20;
		return lowerCase >= 0x61 && lowerCase <= 0x7a;
	}

	function isSpace(unit) {
		return unit == 0x20 || unit == 0x09 || unit == 0x0a || unit == 0x0c || unit == 0x0d;
	}

	function lower(unit) {
		return unit >= 0x41 && unit <= 0x5a ? unit | 0x20 : unit;
	}

	function fromCharCodes(units) {
		let text = "";
		for (let i = 0; i < units.length; i += 8192) text += String.fromCharCode.apply(null, units.slice(i, i + 8192));
		return text;
	}
})();
