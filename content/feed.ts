// Loads and validates content/feedTemplates.json5 (slice 13). Node only (run by scripts/content.sh).
// Step 1: the file's shape, with the zod schema in tools/schema/feed.ts.
// Step 2: rules across fields and against rarities.json5 (below): the lowest tier exists, each
// template uses only known placeholders, the named template shows the name exactly once and the
// anonymous one never does.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";
import type { Content } from "../tools/schema/content";
import { FEED_PLACEHOLDERS, type FeedContent, feedFileSchema } from "../tools/schema/feed";
import { loadContent } from "./validate";

export const FEED_FILE = "feedTemplates.json5";

export type FeedValidationResult = { ok: true; feed: FeedContent } | { ok: false; errors: string[] };

export function readRawFeed(contentDir: string): unknown {
	const text = readFileSync(join(contentDir, FEED_FILE), "utf8");
	try {
		return JSON5.parse<unknown>(text);
	} catch (err) {
		throw new Error(`${FEED_FILE}: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/** The placeholder names a template uses, in order, with repeats. */
export function placeholdersOf(text: string): string[] {
	return [...text.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1] ?? "");
}

function checkTemplate(key: "named" | "anonymous", text: string, errors: string[]): void {
	const where = `feed.templates.${key}`;
	const known = new Set<string>(FEED_PLACEHOLDERS);
	const used = placeholdersOf(text);
	for (const name of used) {
		if (!known.has(name)) errors.push(`${where}: unknown placeholder {${name}} (allowed: ${FEED_PLACEHOLDERS.join(", ")})`);
	}
	// A lone brace would show as text and hints at a typo.
	const stripped = text.replace(/\{[^{}]*\}/g, "");
	if (stripped.includes("{") || stripped.includes("}")) errors.push(`${where}: has a brace outside a placeholder`);
	const names = used.filter((n) => n === "name").length;
	if (key === "named" && names !== 1) errors.push(`${where}: must use {name} exactly once (uses it ${names} times)`);
	if (key === "anonymous" && names !== 0) errors.push(`${where}: must not use {name}`);
	if (!used.includes("model")) errors.push(`${where}: must use {model}`);
}

/** Validates parsed feed content against the rest of content/. Pure, so specs can pass objects in. */
export function validateFeed(raw: unknown, content: Content): FeedValidationResult {
	const parsed = feedFileSchema.safeParse(raw);
	if (!parsed.success) {
		const errors = parsed.error.issues.map((issue) => {
			const where = issue.path.length > 0 ? `feed.${issue.path.join(".")}` : "feed";
			return `${where}: ${issue.message}`;
		});
		return { ok: false, errors };
	}
	const feed = parsed.data;
	const errors: string[] = [];
	if (!content.rarities.rarities.some((r) => r.id === feed.minRarity)) {
		errors.push(`feed.minRarity: ${feed.minRarity} is not a rarity in rarities.json5`);
	}
	checkTemplate("named", feed.templates.named, errors);
	checkTemplate("anonymous", feed.templates.anonymous, errors);
	return errors.length > 0 ? { ok: false, errors } : { ok: true, feed };
}

/** Reads and validates content/feedTemplates.json5 against the rest of content/. */
export function loadFeed(contentDir: string): FeedContent {
	const content = loadContent(contentDir);
	const result = validateFeed(readRawFeed(contentDir), content);
	if (!result.ok) {
		throw new Error(`${FEED_FILE} is invalid:\n  ${result.errors.join("\n  ")}`);
	}
	return result.feed;
}
