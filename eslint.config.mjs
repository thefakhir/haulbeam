// ESLint flat config for roblox-ts code (src/, packages/, tests/specs/).
import tseslint from "typescript-eslint";
import robloxTs from "eslint-plugin-roblox-ts";

// Roblox-only modules. packages/ must stay pure so it runs in Lune and in Node tools.
const ROBLOX_ONLY_IMPORTS = ["@rbxts/services", "@rbxts/profile-store", "@rbxts/react", "@rbxts/react-roblox"];

export default tseslint.config(
	{
		ignores: ["out/**", "out-test/**", "include/**", "build/**", "node_modules/**", "**/*.mjs"],
	},
	...tseslint.configs.recommended,
	robloxTs.configs.recommended,
	{
		files: ["src/**/*.ts", "src/**/*.tsx", "packages/*/src/**/*.ts", "tests/specs/**/*.ts"],
		languageOptions: {
			parserOptions: {
				projectService: false,
				project: ["./tsconfig.spec.json"],
				tsconfigRootDir: import.meta.dirname,
			},
		},
	},
	{
		// Build-time Node code (content validation, codegen, their node:test specs). It runs in
		// Node, not Roblox, so it is typechecked with tsconfig.tools.json and the roblox-ts rules
		// are off.
		files: ["content/**/*.ts", "tools/**/*.ts", "tests/node/**/*.ts"],
		languageOptions: {
			parserOptions: {
				projectService: false,
				project: ["./tsconfig.tools.json"],
				tsconfigRootDir: import.meta.dirname,
			},
		},
		rules: Object.fromEntries(Object.keys(robloxTs.rules).map((name) => [`roblox-ts/${name}`, "off"])),
	},
	{
		// Pure packages: no Roblox services, no task scheduler, no Instance APIs.
		files: ["packages/*/src/**/*.ts"],
		rules: {
			"no-restricted-imports": [
				"error",
				{ paths: ROBLOX_ONLY_IMPORTS.map((name) => ({ name, message: "packages/ must stay Roblox-free." })) },
			],
			"no-restricted-globals": [
				"error",
				{ name: "game", message: "packages/ must stay Roblox-free." },
				{ name: "workspace", message: "packages/ must stay Roblox-free." },
				{ name: "task", message: "packages/ must stay Roblox-free (no task library)." },
				{ name: "Instance", message: "packages/ must stay Roblox-free." },
			],
		},
	},
);
