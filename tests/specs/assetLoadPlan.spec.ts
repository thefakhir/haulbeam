// AssetLoader's decisions: when to call Roblox, which fallback reason, and the counts
// (shared/art/loadPlan.ts).
import { imageUri, modelOutcome, shouldLoad, summarise } from "shared/art/loadPlan";
import { ART_IMAGES, ART_MODEL_KEYS, ART_MODELS } from "shared/generated/art";
import { describe, expect } from "./harness";

describe("shouldLoad", (it) => {
	it("skips assets without an id", () => {
		expect(shouldLoad(0)).toBe(false);
		expect(shouldLoad(-5)).toBe(false);
		expect(shouldLoad(1.5)).toBe(false);
	});
	it("loads a real id", () => {
		expect(shouldLoad(75301147837982)).toBe(true);
	});
});

describe("modelOutcome", (it) => {
	it("falls back with no_id before calling Roblox", () => {
		const o = modelOutcome("a", 0, true, 4, 4);
		expect(o.kind === "fallback" && o.reason === "no_id").toBe(true);
	});
	it("falls back with load_failed when LoadAssetAsync errors", () => {
		const o = modelOutcome("a", 123, false, 0, 0);
		expect(o.kind === "fallback" && o.reason === "load_failed").toBe(true);
	});
	it("falls back with empty when nothing matches the .glb", () => {
		const a = modelOutcome("a", 123, true, 0, 0);
		const b = modelOutcome("a", 123, true, 3, 0);
		expect(a.kind === "fallback" && a.reason === "empty").toBe(true);
		expect(b.kind === "fallback" && b.reason === "empty").toBe(true);
	});
	it("is loaded when parts match", () => {
		const o = modelOutcome("a", 123, true, 4, 4);
		expect(o.kind === "loaded" && o.parts === 4).toBe(true);
	});
});

describe("summarise", (it) => {
	it("counts loaded plus fallback as the total, by reason", () => {
		const s = summarise([
			modelOutcome("a", 1, true, 2, 2),
			modelOutcome("b", 0, true, 2, 2),
			modelOutcome("c", 2, false, 0, 0),
			modelOutcome("d", 3, true, 1, 1),
		]);
		expect(s.total).toBe(4);
		expect(s.loaded).toBe(2);
		expect(s.fallback).toBe(2);
		expect(s.byReason.no_id).toBe(1);
		expect(s.byReason.load_failed).toBe(1);
		expect(s.loaded + s.fallback).toBe(s.total);
	});
});

describe("imageUri", (it) => {
	it("is empty without an id, so callers fall back", () => {
		expect(imageUri(0)).toBe("");
	});
	it("is an rbxassetid uri with an id", () => {
		expect(imageUri(42)).toBe("rbxassetid://42");
	});
});

describe("generated art table", (it) => {
	it("lists every model key once", () => {
		const seen = new Set<string>();
		for (const k of ART_MODEL_KEYS) {
			expect(seen.has(k)).toBe(false);
			seen.add(k);
			expect(ART_MODELS[k].key).toBe(k);
		}
	});
	it("gives every model at least one part, each with a bible slot and a colour", () => {
		for (const k of ART_MODEL_KEYS) {
			const m = ART_MODELS[k];
			expect(m.parts.size() > 0).toBe(true);
			for (const p of m.parts) {
				expect(["primary", "secondary", "trim", "glow", "glass"].includes(p.slot)).toBe(true);
				expect(p.colorHex.match("^#%x%x%x%x%x%x$")[0] !== undefined).toBe(true);
			}
		}
	});
	it("has bounds with the base at y = 0 (bible 7.3 origin rule)", () => {
		for (const k of ART_MODEL_KEYS) {
			expect(math.abs(ART_MODELS[k].boundsMin.y) < 0.02).toBe(true);
		}
	});
	it("has the beam chevron and the six Dock Ring sky faces", () => {
		expect(ART_IMAGES.beam_chevron.path).toBe("ui/beam_chevron.png");
		expect(ART_IMAGES.sky_dockRing_Up.path).toBe("environment/sky/dockRing/sky_dockRing_Up.png");
	});
});
