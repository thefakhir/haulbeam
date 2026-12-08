// Rare-catch feed content validation and codegen specs (Node, node:test through tsx).
// Run: scripts/test-file.sh tests/node/feed.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { placeholdersOf, readRawFeed, validateFeed } from "../../content/feed";
import { loadContent } from "../../content/validate";
import { GENERATED_FEED_PATH, renderFeed } from "../../tools/codegen-feed";

const root = resolve(__dirname, "../..");
const contentDir = join(root, "content");
const content = loadContent(contentDir);

type RawFeed = {
	minRarity: string;
	publishIntervalSeconds: number;
	shownLines: number;
	maxNameLength: number;
	templates: { named: string; anonymous: string } & Record<string, unknown>;
} & Record<string, unknown>;

function raw(): RawFeed {
	return JSON.parse(JSON.stringify(readRawFeed(contentDir))) as RawFeed;
}

function expectErrors(input: unknown, ...fragments: string[]): void {
	const result = validateFeed(input, content);
	assert.equal(result.ok, false, "expected validation to fail");
	if (result.ok) return;
	const all = result.errors.join("\n");
	for (const f of fragments) assert.ok(all.includes(f), `expected an error with "${f}", got:\n${all}`);
}

describe("feedTemplates.json5", () => {
	it("the committed file is valid and the generated module is up to date", () => {
		const result = validateFeed(raw(), content);
		assert.equal(result.ok, true, result.ok ? "" : result.errors.join("\n"));
		if (!result.ok) return;
		assert.equal(readFileSync(join(root, GENERATED_FEED_PATH), "utf8"), renderFeed(result.feed));
	});
	it("keeps the plan's numbers: Epic and up, 1 line per 10 s, last 5 lines", () => {
		const r = raw();
		assert.equal(r.minRarity, "E");
		assert.equal(r.publishIntervalSeconds, 10);
		assert.equal(r.shownLines, 5);
	});
	it("fails on an unknown placeholder or a stray brace", () => {
		const r = raw();
		r.templates.named = "{name} rebooted {a} {model} at {url}!";
		expectErrors(r, "unknown placeholder {url}");
		const s = raw();
		s.templates.anonymous = "A pilot rebooted {a} {model}! }";
		expectErrors(s, "brace outside a placeholder");
	});
	it("the named template shows the name once; the anonymous one never does", () => {
		const r = raw();
		r.templates.named = "Someone rebooted {a} {model}!";
		expectErrors(r, "templates.named: must use {name} exactly once");
		const s = raw();
		s.templates.anonymous = "{name} rebooted {a} {model}!";
		expectErrors(s, "templates.anonymous: must not use {name}");
	});
	it("fails on an unknown tier, a free-text template key, an endless list or a fast rate", () => {
		const r = raw();
		r.minRarity = "M";
		expectErrors(r, "minRarity: M is not a rarity");
		const s = raw();
		s.templates.custom = "{name} says hi";
		expectErrors(s, "templates");
		const t = raw();
		t.shownLines = 50;
		expectErrors(t, "shownLines");
		const u = raw();
		u.publishIntervalSeconds = 1;
		expectErrors(u, "publishIntervalSeconds");
	});
	it("placeholdersOf lists every placeholder in order", () => {
		assert.deepEqual(placeholdersOf("{name} got {a} {size} {model}"), ["name", "a", "size", "model"]);
	});
});
