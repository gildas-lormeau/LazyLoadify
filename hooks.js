/* global Element, Node, Document, HTMLImageElement, HTMLIFrameElement, queueMicrotask */

(() => {
	"use strict";

	const createTagRewriter = globalThis.createTagRewriter;
	delete globalThis.createTagRewriter;
	if (typeof createTagRewriter != "function") {
		return;
	}

	const LOADING_ATTRIBUTE_NAME = "loading";
	const LAZY_LOADING_VALUE = "lazy";
	const MARKED_LAZY_LOADING_VALUE = "LAZY";
	const IMAGE_SOURCE_ATTRIBUTES = new Set(["src", "srcset"]);
	const FRAME_SOURCE_ATTRIBUTES = new Set(["src"]);
	const CHARACTER_CODES_CHUNK_LENGTH = 8192;

	const setAttribute = Element.prototype.setAttribute;
	const getAttribute = Element.prototype.getAttribute;
	const hasAttribute = Element.prototype.hasAttribute;
	const removeAttribute = Element.prototype.removeAttribute;
	const isConnected = Object.getOwnPropertyDescriptor(Node.prototype, "isConnected").get;
	const markedImages = new WeakSet();

	hookSetter(HTMLImageElement.prototype, "src", markLazy);
	hookSetter(HTMLImageElement.prototype, "srcset", markLazy);
	hookSetter(HTMLIFrameElement.prototype, "src", markLazy);
	hookMethod(Element.prototype, "setAttribute", function (name) {
		const attributeName = String(name).toLowerCase();
		if ((this instanceof HTMLImageElement && IMAGE_SOURCE_ATTRIBUTES.has(attributeName)) ||
			(this instanceof HTMLIFrameElement && FRAME_SOURCE_ATTRIBUTES.has(attributeName))) {
			markLazy(this);
		}
	});
	hookMethod(HTMLImageElement.prototype, "decode", function () {
		const loading = getAttribute.call(this, LOADING_ATTRIBUTE_NAME);
		if (loading && loading.toLowerCase() == LAZY_LOADING_VALUE) {
			removeAttribute.call(this, LOADING_ATTRIBUTE_NAME);
		}
	});
	hookMethod(Document.prototype, "write", null, rewriteMarkupArguments);
	hookMethod(Document.prototype, "writeln", null, rewriteMarkupArguments);

	function markLazy(element) {
		if (hasAttribute.call(element, LOADING_ATTRIBUTE_NAME)) {
			return;
		}
		setAttribute.call(element, LOADING_ATTRIBUTE_NAME, MARKED_LAZY_LOADING_VALUE);
		if (element instanceof HTMLImageElement && !markedImages.has(element)) {
			markedImages.add(element);
			queueMicrotask(() => {
				markedImages.delete(element);
				if (!isConnected.call(element) && getAttribute.call(element, LOADING_ATTRIBUTE_NAME) == MARKED_LAZY_LOADING_VALUE) {
					removeAttribute.call(element, LOADING_ATTRIBUTE_NAME);
				}
			});
		}
	}

	function rewriteMarkupArguments(args) {
		const markup = Array.prototype.join.call(args, "");
		const rewriter = createTagRewriter(Uint16Array);
		const units = Uint16Array.from({ length: markup.length }, (_, index) => markup.charCodeAt(index));
		return [fromCharCodes(rewriter.push(units)) + fromCharCodes(rewriter.flush())];
	}

	function fromCharCodes(units) {
		let text = "";
		for (let index = 0; index < units.length; index += CHARACTER_CODES_CHUNK_LENGTH) {
			text += String.fromCharCode.apply(null, units.subarray(index, index + CHARACTER_CODES_CHUNK_LENGTH));
		}
		return text;
	}

	function hookSetter(prototype, property, before) {
		const descriptor = Object.getOwnPropertyDescriptor(prototype, property);
		const nativeSetter = descriptor.set;
		descriptor.set = {
			set(value) {
				try {
					before(this);
				} catch {
					// ignored
				}
				return nativeSetter.call(this, value);
			}
		}.set;
		disguise(descriptor.set, nativeSetter);
		Object.defineProperty(prototype, property, descriptor);
	}

	function hookMethod(prototype, name, before, transformArguments) {
		const nativeMethod = prototype[name];
		const method = {
			[name](...args) {
				try {
					if (before) {
						before.apply(this, args);
					}
					if (transformArguments) {
						args = transformArguments(args);
					}
				} catch {
					// ignored
				}
				return nativeMethod.apply(this, args);
			}
		}[name];
		disguise(method, nativeMethod);
		Object.defineProperty(prototype, name, { ...Object.getOwnPropertyDescriptor(prototype, name), value: method });
	}

	function disguise(hook, nativeFunction) {
		Object.defineProperty(hook, "name", { value: nativeFunction.name, configurable: true });
		Object.defineProperty(hook, "length", { value: nativeFunction.length, configurable: true });
		const toString = function toString() {
			return Function.prototype.toString.call(nativeFunction);
		};
		Object.defineProperty(hook, "toString", { value: toString, configurable: true, writable: true });
	}
})();
