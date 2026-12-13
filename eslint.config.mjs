import js from "@eslint/js";

export default [
	{
		ignores: [
			"node_modules/**",
			"test/pages/**"
		]
	},
	js.configs.recommended,
	{
		languageOptions: {
			ecmaVersion: 2025,
			sourceType: "script"
		},
		rules: {
			"indent": [
				"error",
				"tab",
				{
					"SwitchCase": 1
				}
			],
			"linebreak-style": [
				"error",
				"unix"
			],
			"quotes": [
				"error",
				"double"
			],
			"semi": [
				"error",
				"always"
			],
			"no-console": [
				"warn"
			],
			"no-empty": [
				"error",
				{
					"allowEmptyCatch": true
				}
			]
		}
	},
	{
		files: ["**/*.mjs"],
		languageOptions: {
			sourceType: "module",
			globals: {
				console: "readonly",
				process: "readonly",
				Buffer: "readonly",
				URL: "readonly",
				TextEncoder: "readonly",
				TextDecoder: "readonly",
				WebSocket: "readonly",
				setTimeout: "readonly",
				clearTimeout: "readonly"
			}
		}
	}
];
