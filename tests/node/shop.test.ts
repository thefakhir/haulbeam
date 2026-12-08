// Shop content validation and codegen (slice 11a; Node, node:test through tsx), and an import
// check that keeps the shop away from the economy: the shop's code may not import the ledger,
// the RNG, the collection rolls, income, training or fleet modules.
// Run: scripts/test-file.sh tests/node/shop.test.ts
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { loadRegistry } from "../../content/registry";
import { contrastRatio, readRawShop, relativeLuminance, validateShop } from "../../content/shop";
import { GENERATED_SHOP_PATH, renderShop } from "../../tools/codegen-shop";
import type { ShopContent } from "../../tools/schema/shop";

const root = resolve(__dirname, "../..");
const contentDir = join(root, "content");
const { registry } = loadRegistry(contentDir);

type Raw = { passes: Array<Record<string, unknown>>; cosmetics: Array<Record<string, unknown>> };

function raw(): Raw {
	return JSON.parse(JSON.stringify(readRawShop(contentDir))) as Raw;
}

function first<T>(items: T[]): T {
	const item = items[0];
	assert.ok(item !== undefined);
	return item;
}

function expectErrors(input: unknown, ...fragments: string[]): void {
	const result = validateShop(input, registry);
	assert.equal(result.ok, false, "expected validation to fail");
	if (result.ok) return;
	for (const fragment of fragments) {
		assert.ok(
			result.errors.some((e) => e.includes(fragment)),
			`expected an error mentioning "${fragment}", got:\n${result.errors.join("\n")}`,
		);
	}
}

describe("shop content", () => {
	it("is valid as committed", () => {
		const result = validateShop(raw(), registry);
		assert.ok(result.ok, result.ok ? "" : result.errors.join("\n"));
	});

	it("refuses any field a pass or cosmetic could grant value with", () => {
		const p = raw();
		first(p.passes).scrap = 1000;
		expectErrors(p, "shop.passes.0");
		const c = raw();
		first(c.cosmetics).beamPower = 5;
		expectErrors(c, "shop.cosmetics.0");
		const b = raw();
		first(b.passes).bots = ["scuttler_rustback"];
		expectErrors(b, "shop.passes.0");
	});

	it("pass ids are whole numbers from 0, and two passes cannot share a real id", () => {
		const neg = raw();
		first(neg.passes).passId = -1;
		expectErrors(neg, "shop.passes.0.passId");
		const frac = raw();
		first(frac.passes).passId = 1.5;
		expectErrors(frac, "shop.passes.0.passId");
		const dup = raw();
		for (const p of dup.passes) p.passId = 123456;
		expectErrors(dup, "pass id 123456 is also used by");
		const zeros = raw();
		for (const p of zeros.passes) p.passId = 0;
		assert.ok(validateShop(zeros, registry).ok, "several passes may wait at id 0");
	});

	it("every cosmetic names a pass, every pass unlocks one, ids are unique against the Registry", () => {
		const unknown = raw();
		first(unknown.cosmetics).pass = "trail_pack";
		expectErrors(unknown, "pass trail_pack is not in shop.passes");
		const empty = raw();
		empty.cosmetics = empty.cosmetics.filter((c) => c.pass !== "dock_pack");
		expectErrors(empty, "(dock_pack): the pass unlocks no cosmetic");
		const clash = raw();
		first(clash.cosmetics).id = "beam_walkers";
		expectErrors(clash, "id is already a Registry cosmetic");
		const dup = raw();
		dup.cosmetics.push({ ...first(dup.cosmetics) });
		expectErrors(dup, "duplicate id");
	});

	it("beam colours stay clear of the reserved beam colours and the Registry's", () => {
		const cyan = raw();
		first(cyan.cosmetics).mainHex = "#40F0FF";
		expectErrors(cyan, "too close to the beam's main colour");
		const amber = raw();
		first(amber.cosmetics).glowHex = "#FFB030";
		expectErrors(amber, "too close to the beam's strain colour");
		const mint = raw();
		first(mint.cosmetics).mainHex = "#30FF9A";
		expectErrors(mint, "too close to beam_scuttlers");
	});

	it("dock themes: a ring unlike the default, a dark deck, a readable ring", () => {
		const dockIndex = (r: Raw) => r.cosmetics.findIndex((c) => c.slot === "dock");
		const ring = raw();
		const ri = dockIndex(ring);
		const rc = ring.cosmetics[ri];
		assert.ok(rc);
		rc.ringHex = "#3FF0FF";
		expectErrors(ring, "too close to the default ring");
		const bright = raw();
		const bc = bright.cosmetics[dockIndex(bright)];
		assert.ok(bc);
		bc.deckHex = "#8C97AF";
		expectErrors(bright, "is too bright");
		const dark = raw();
		const kc = dark.cosmetics[dockIndex(dark)];
		assert.ok(kc);
		kc.deckHex = "#1E0B4A";
		expectErrors(dark, "darker than the darkest allowed surface");
		const dim = raw();
		const dc = dim.cosmetics[dockIndex(dim)];
		assert.ok(dc);
		dc.ringHex = "#40304F";
		expectErrors(dim, "ring on deck contrast");
		assert.ok(relativeLuminance("#000000") === 0 && Math.abs(contrastRatio("#FFFFFF", "#000000") - 21) < 1e-9);
	});

	it("the committed generated file matches the content", () => {
		const result = validateShop(raw(), registry);
		assert.ok(result.ok);
		const rendered = renderShop((result as { shop: ShopContent }).shop);
		assert.equal(readFileSync(join(root, GENERATED_SHOP_PATH), "utf8"), rendered);
	});
});

describe("shop code stays away from the economy", () => {
	/** Module paths the shop's code must never import. */
	const FORBIDDEN = [
		/@haulbeam\/ledger/,
		/@haulbeam\/rng/,
		/shared\/collection\//,
		/shared\/economy\//,
		/shared\/training\//,
		/shared\/fleet\//,
		/shared\/towserver\//,
		// Each name is matched whole, so "Docks" (plots and pads) is listed as well as "Dock".
		/\.\/(Income|Fleet|Training|Collection|Tow|Spawn|Dock|Docks|Zone|ZoneArt|BotBuilder)"/,
	];
	const files = [
		...readdirSync(join(root, "src/shared/shop")).map((f) => join("src/shared/shop", f)),
		"src/server/services/Shop.ts",
		"src/client/shopClient.ts",
		"src/client/ui/ShopPanel.ts",
	];

	it("the guard matches whole module names", () => {
		const hits = (path: string) => FORBIDDEN.some((bad) => bad.test(`${path}"`));
		assert.ok(hits("./Docks"));
		assert.ok(hits("./Dock"));
		assert.ok(hits("./Income"));
		assert.ok(!hits("./DockBanner"));
		assert.ok(!hits("./Registry"));
		assert.ok(!hits("./Profile"));
	});

	for (const file of files) {
		it(`${file} imports nothing from the economy`, () => {
			const text = readFileSync(join(root, file), "utf8");
			const imports = [...text.matchAll(/^import[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[1] ?? "");
			assert.ok(imports.length > 0, "expected at least one import");
			for (const path of imports) {
				for (const bad of FORBIDDEN) assert.ok(!bad.test(`${path}"`), `${file} imports ${path}`);
			}
		});
	}

	it("the server's shop writes only the cosmetics of a profile", () => {
		const text = readFileSync(join(root, "src/server/services/Shop.ts"), "utf8");
		const dataUses = [...text.matchAll(/\bdata\.(\w+)/g)].map((m) => m[1]);
		assert.ok(dataUses.length > 0);
		assert.deepEqual([...new Set(dataUses)], ["cosmetics"]);
	});
});
