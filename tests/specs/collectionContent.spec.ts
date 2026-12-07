// Slice 4 content in Lune: every collection table is a valid basis-point table by
// @haulbeam/rng's own checkBasisPoints (the Node validator re-implements the sum; this proves the
// generated tables agree with the package the roller uses), and the model set is the one planned.
import { checkBasisPoints, weightsOf } from "@haulbeam/rng";
import { baseTables } from "shared/collection/tables";
import { BOT_MODELS, FAMILIES, RARITIES, SIZES, SPAWNS, VARIANTS } from "shared/content/generatedCollection";
import { describe, expect } from "./harness";

describe("collection bp sums", (it) => {
	it("rarity table sums to 10,000", () => {
		expect(checkBasisPoints(weightsOf(RARITIES))).toBe(undefined);
	});
	it("size table sums to 10,000", () => {
		expect(checkBasisPoints(weightsOf(SIZES))).toBe(undefined);
	});
	it("variant table sums to 10,000", () => {
		expect(checkBasisPoints(weightsOf(VARIANTS))).toBe(undefined);
	});
	it("every zone's model table for every non-zero tier sums to 10,000", () => {
		for (const spawn of SPAWNS) {
			for (const r of RARITIES) {
				const entries = spawn.models[r.id];
				if (r.weight === 0 && entries === undefined) continue;
				expect(entries !== undefined).toBe(true);
				expect(checkBasisPoints(weightsOf(entries ?? []))).toBe(undefined);
			}
		}
	});
	it("spawn model tables list only models of their tier", () => {
		const tierOf = new Map<string, string>();
		for (const m of BOT_MODELS) tierOf.set(m.id, m.rarity);
		for (const spawn of SPAWNS) {
			for (const r of RARITIES) {
				for (const e of spawn.models[r.id] ?? []) expect(tierOf.get(e.id)).toBe(r.id);
			}
		}
	});
});

describe("collection content", (it) => {
	it("has the 10 Dock Ring models in 2 families, one per tier per family", () => {
		expect(BOT_MODELS.size()).toBe(10);
		expect(FAMILIES.size()).toBe(2);
		for (const f of FAMILIES) {
			const tiers = new Set<string>();
			for (const m of BOT_MODELS) if (m.family === f.id) tiers.add(m.rarity);
			expect(tiers.size()).toBe(RARITIES.size());
		}
	});
	it("keeps the four existing base meshes as model ids", () => {
		const ids = new Set<string>();
		for (const m of BOT_MODELS) ids.add(m.id);
		for (const id of ["scuttler_rustback", "scuttler_platebug", "walker_strider", "walker_stomper"]) {
			expect(ids.has(id)).toBe(true);
		}
	});
	it("matches the plan's fixed numbers", () => {
		// PLAN 1.3 and 1.5: Tiny 0.6x, Colossal 2.2x; Chrome 1.1, Inverted 1.2, Prototype 2.0 at 1/500.
		expect(SIZES[0].multiplierBp).toBe(6000);
		expect(SIZES[SIZES.size() - 1].multiplierBp).toBe(22000);
		const variant = new Map<string, { multiplierBp: number; weight: number }>();
		for (const v of VARIANTS) variant.set(v.id, v);
		expect(variant.get("standard")?.multiplierBp).toBe(10000);
		expect(variant.get("chrome")?.multiplierBp).toBe(11000);
		expect(variant.get("inverted")?.multiplierBp).toBe(12000);
		expect(variant.get("prototype")?.multiplierBp).toBe(20000);
		expect(variant.get("prototype")?.weight).toBe(20);
	});
	it("rarity colours are the bible's", () => {
		const hex = new Map<string, string>();
		for (const r of RARITIES) hex.set(r.id, r.colorHex);
		expect(hex.get("common")).toBe("#B8C0CC");
		expect(hex.get("uncommon")).toBe("#4ADE80");
		expect(hex.get("rare")).toBe("#B46BFF");
		expect(hex.get("epic")).toBe("#FF4FD8");
		expect(hex.get("legendary")).toBe("#FFC23D");
	});
	it("baseTables gives the Dock Ring tables", () => {
		const t = baseTables("dock_ring");
		expect(t.rarity).toBe(RARITIES);
		expect(t.sizes).toBe(SIZES);
		expect(t.variants).toBe(VARIANTS);
	});
});
