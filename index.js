/* global document, addEventListener, MutationObserver, IntersectionObserver, innerHeight, innerWidth, scrollX, scrollY, setTimeout, clearTimeout */

"use strict";

const SRC_ATTRIBUTE_NAME = "src";
const SRCSET_ATTRIBUTE_NAME = "srcset";
const POSTER_ATTRIBUTE_NAME = "poster";
const LOADING_ATTRIBUTE_NAME = "loading";
const PRELOAD_ATTRIBUTE_NAME = "preload";
const IMG_TAG_NAME = "IMG";
const VIDEO_TAG_NAME = "VIDEO";
const AUDIO_TAG_NAME = "AUDIO";
const SOURCE_TAG_NAME = "SOURCE";
const IFRAME_TAG_NAME = "IFRAME";
const EMBED_TAG_NAME = "EMBED";
const TAG_NAMES_WITH_SRC_ATTRIBUTE = new Set([IMG_TAG_NAME, VIDEO_TAG_NAME, AUDIO_TAG_NAME, SOURCE_TAG_NAME, EMBED_TAG_NAME]);
const TAG_NAMES_WITH_SRCSET_ATTRIBUTE = new Set([IMG_TAG_NAME, SOURCE_TAG_NAME]);
const TAG_NAMES_WITH_POSTER_ATTRIBUTE = new Set([VIDEO_TAG_NAME]);
const MEDIA_TAG_NAMES = new Set([VIDEO_TAG_NAME, AUDIO_TAG_NAME]);
const OBSERVED_TAGS_SELECTOR = Array.from(TAG_NAMES_WITH_SRC_ATTRIBUTE).join(",");
const UNSENT_READY_STATE = 0;
const HTTP_URL_TEST_REGEXP = /^https?:\/\//;
const DOM_CONTENT_LOADED_EVENT = "DOMContentLoaded";
const LOAD_EVENT = "load";
const MARKED_LAZY_LOADING_VALUE = "LAZY";
const MARKED_NO_PRELOAD_VALUE = "NONE";
const LOADING_READY_STATE = "loading";
const EMPTY_DEFAULT_DATA_URI = "data:,";
const EMPTY_IMAGE_DATA_URI = "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";
const EMPTY_TEXT_DATA_URI = "data:text/plain,";
const EMPTY_DATA_URI = new Map([
	[VIDEO_TAG_NAME, EMPTY_DEFAULT_DATA_URI],
	[AUDIO_TAG_NAME, EMPTY_DEFAULT_DATA_URI],
	[SOURCE_TAG_NAME, EMPTY_IMAGE_DATA_URI],
	[IMG_TAG_NAME, EMPTY_IMAGE_DATA_URI],
	[EMBED_TAG_NAME, EMPTY_TEXT_DATA_URI]
]);
const MUTATION_OBSERVER_OPTIONS = { childList: true, subtree: true };
const MINIMUM_INTERSECTION_RATIO = 0;
const MUTATION_OBSERVER_TIMEOUT = 2500;

observeDocumentMutations();
addEventListener(LOAD_EVENT, loadUndisplayedLazyFrames);

function observeDocumentMutations() {
	const disconnectObserverTimeout = {};
	const mutationObserver = new MutationObserver(mutationsList => mutationObserverCallback(mutationsList, callDeferDisconnectObserver));
	mutationObserver.observe(document, MUTATION_OBSERVER_OPTIONS);
	addEventListener(DOM_CONTENT_LOADED_EVENT, callDeferDisconnectObserver);

	function callDeferDisconnectObserver() {
		if (document.readyState != LOADING_READY_STATE) {
			deferDisconnectObserver(mutationObserver, disconnectObserverTimeout);
		}
	}
}

function deferDisconnectObserver(mutationObserver, disconnectObserverTimeout) {
	if (disconnectObserverTimeout.id) {
		clearTimeout(disconnectObserverTimeout.id);
	}
	disconnectObserverTimeout.id = setTimeout(() => mutationObserver.disconnect(), MUTATION_OBSERVER_TIMEOUT);
}

function mutationObserverCallback(mutationsList, onProgressCallback) {
	const addedNodes = getAddedNodes(mutationsList);
	const heldBackMedia = addedNodes.filter(mediaIsHeldBack);
	const observedNodes = addedNodes.filter(matchObservedNode);
	heldBackMedia.forEach(releaseMediaWhenDisplayed);
	observedNodes.forEach(observeNodeIntersection);
	if (heldBackMedia.length || observedNodes.length) {
		onProgressCallback();
	}
}

function getAddedNodes(mutationsList) {
	const addedNodes = [];
	mutationsList.forEach(mutationRecord => {
		const newNodes = new Set(mutationRecord.addedNodes);
		newNodes.forEach(node => {
			if (node.querySelectorAll) {
				node.querySelectorAll(OBSERVED_TAGS_SELECTOR).forEach(node => newNodes.add(node));
			}
		});
		addedNodes.splice(0, 0, ...Array.from(newNodes).filter(node => TAG_NAMES_WITH_SRC_ATTRIBUTE.has(node.tagName)));
	});
	return addedNodes;
}

function matchObservedNode(node) {
	return !node.hasAttribute(LOADING_ATTRIBUTE_NAME) &&
		!mediaIsHeldBack(node) &&
		!(node.tagName == SOURCE_TAG_NAME && mediaIsHeldBack(node.parentElement)) &&
		nodeIsHidden(node);
}

function mediaIsHeldBack(node) {
	return Boolean(node) && MEDIA_TAG_NAMES.has(node.tagName) && node.getAttribute(PRELOAD_ATTRIBUTE_NAME) == MARKED_NO_PRELOAD_VALUE;
}

function releaseMediaWhenDisplayed(node) {
	const poster = nodeIsHidden(node) ? resetSource(node, POSTER_ATTRIBUTE_NAME) : undefined;
	const intersectionObserver = new IntersectionObserver((entries, observer) => {
		if (entries.some(entry => entry.isIntersecting)) {
			setSource(node, POSTER_ATTRIBUTE_NAME, poster);
			if (node.getAttribute(PRELOAD_ATTRIBUTE_NAME) == MARKED_NO_PRELOAD_VALUE) {
				node.removeAttribute(PRELOAD_ATTRIBUTE_NAME);
			}
			observer.disconnect();
		}
	});
	intersectionObserver.observe(node);
}

function nodeIsHidden(node) {
	const boundingClientRect = node.getBoundingClientRect();
	return nodeIsReachable(boundingClientRect) && (boundingClientRect.bottom < 0 ||
		boundingClientRect.top > innerHeight ||
		boundingClientRect.right < 0 ||
		boundingClientRect.left > innerWidth);
}

function nodeIsReachable(boundingClientRect) {
	return boundingClientRect.bottom + scrollY >= 0 && boundingClientRect.right + scrollX >= 0;
}

function loadUndisplayedLazyFrames() {
	document.querySelectorAll(IFRAME_TAG_NAME).forEach(frame => {
		if (frame.getAttribute(LOADING_ATTRIBUTE_NAME) == MARKED_LAZY_LOADING_VALUE && nodeIsUndisplayed(frame)) {
			frame.removeAttribute(LOADING_ATTRIBUTE_NAME);
		}
	});
}

function nodeIsUndisplayed(node) {
	const boundingClientRect = node.getBoundingClientRect();
	return !node.getClientRects().length || !boundingClientRect.width || !boundingClientRect.height || !nodeIsReachable(boundingClientRect);
}

function observeNodeIntersection(node) {
	const src = resetSource(node, SRC_ATTRIBUTE_NAME);
	const srcset = resetSource(node, SRCSET_ATTRIBUTE_NAME);
	const poster = resetSource(node, POSTER_ATTRIBUTE_NAME);
	const intersectionObserver = new IntersectionObserver((entries, observer) => intersectionObserverCallback(entries, node, observer, { src, srcset, poster }));
	intersectionObserver.observe(node.tagName == SOURCE_TAG_NAME ? node.parentElement : node);
}

function intersectionObserverCallback(entries, node, observer, values) {
	const entry = entries[0];
	if (entry) {
		if (entry.intersectionRatio > MINIMUM_INTERSECTION_RATIO) {
			replaceSource(node, values);
			observer.disconnect();
		}
	}
}

function replaceSource(node, values) {
	setSource(node, SRC_ATTRIBUTE_NAME, values.src);
	if (TAG_NAMES_WITH_SRCSET_ATTRIBUTE.has(node.tagName)) {
		setSource(node, SRCSET_ATTRIBUTE_NAME, values.srcset);
	}
	if (TAG_NAMES_WITH_POSTER_ATTRIBUTE.has(node.tagName)) {
		setSource(node, POSTER_ATTRIBUTE_NAME, values.poster);
	}
}

function resetSource(node, attributeName) {
	const originalValue = node[attributeName];
	if (originalValue && HTTP_URL_TEST_REGEXP.test(originalValue)) {
		node[attributeName] = EMPTY_DATA_URI.get(node.tagName);
		return originalValue;
	}
}

function setSource(node, attributeName, value) {
	if (node[attributeName] == EMPTY_DATA_URI.get(node.tagName)) {
		if (value) {
			node[attributeName] = value;
		} else {
			node.removeAttribute(attributeName);
			if (node.readyState === UNSENT_READY_STATE) {
				node.load();
			}
		}
	}
}