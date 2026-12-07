// Preparing an uploaded mesh as a bot or prop template (shared/art/botTemplate.ts): reveal order by
// slot and the choice of PrimaryPart.
import { primaryPartIndex, revealOrderForSlot } from "shared/art/botTemplate";
import { ART_MODELS } from "shared/generated/art";
import { BOT_MODELS } from "shared/content/generatedCollection";
import { describe, expect } from "./harness";

describe("revealOrderForSlot", (it) => {
	it("snaps the frame in first, then the body, then panels and glass, and the eyes last", () => {
		expect(revealOrderForSlot("trim") < revealOrderForSlot("primary")).toBe(true);
		expect(revealOrderForSlot("primary") < revealOrderForSlot("secondary")).toBe(true);
		expect(revealOrderForSlot("secondary") < revealOrderForSlot("glass")).toBe(true);
		expect(revealOrderForSlot("glass") < revealOrderForSlot("glow")).toBe(true);
	});
	it("gives an unknown slot a middle order instead of failing", () => {
		expect(revealOrderForSlot("mystery")).toBe(revealOrderForSlot("secondary"));
	});
});

describe("primaryPartIndex", (it) => {
	it("picks the first primary part", () => {
		expect(primaryPartIndex(["glow", "trim", "primary", "primary"])).toBe(2);
	});
	it("falls back to the first part that is not glow or glass", () => {
		expect(primaryPartIndex(["glow", "glass", "secondary"])).toBe(2);
	});
	it("uses the first part when every part glows", () => {
		expect(primaryPartIndex(["glow", "glow"])).toBe(0);
	});
	it("has no answer for an empty model", () => {
		expect(primaryPartIndex([])).toBe(undefined);
	});
});

describe("slice-2 art", (it) => {
	it("has an uploaded mesh with a primary part and eyes for every bot model", () => {
		for (const row of BOT_MODELS) {
			const art = ART_MODELS[row.id as keyof typeof ART_MODELS];
			expect(art !== undefined).toBe(true);
			expect(art.assetId > 0).toBe(true);
			const slots = art.parts.map((p) => p.slot as string);
			expect(primaryPartIndex(slots) !== undefined).toBe(true);
			expect(slots.includes("glow")).toBe(true);
		}
	});
	it("has the scrap cluster and the dock pad with a glow ring", () => {
		expect(ART_MODELS.pickup_scrap_cluster.assetId > 0).toBe(true);
		let ring = false;
		for (const p of ART_MODELS.pad_dock.parts) if (p.slot === "glow") ring = true;
		expect(ring).toBe(true);
	});
	it("gives the placeholder bot a primary part and eyes", () => {
		const parts = ART_MODELS.scuttler_rustback.parts.map((p) => p.slot as string);
		expect(primaryPartIndex(parts) !== undefined).toBe(true);
		expect(parts.includes("glow")).toBe(true);
	});
});
