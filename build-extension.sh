#!/bin/sh
rm -f lazy-loadify-extension.zip

zip -r lazy-loadify-extension.zip manifest.json index.js rewriter.js background.js hooks.js