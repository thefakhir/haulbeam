// packages/primitive-bot-grammar: every bot stays within 12 parts, uses only the five slots, has
// eyes in the glow slot on trim plates, and reveals its eyes last.
// Run: scripts/test-file.sh tests/specs/primitiveBotGrammar.spec.ts
import {
	BotRow,
	DIM_EYE_HEX,
	DRIFTLING_PARTS,
	FIXED_BOT_PARTS,
	HAULER_PARTS,
	MAX_BOT_PARTS,
	MAX_FALLBACK_LEGS,
	ORBITER_PARTS,
	WALKER_PARTS,
	buildBotSpec,
	fallbackLegs,
	buildBeaconMastSpec,
	buildCapacitorRigSpec,
	buildPowerCellSpec,
	buildScrapClusterSpec,
	partsInSlot,
	specHeight,
} from "@haulbeam/primitive-bot-grammar";
import { modelOf, rarityOf } from "shared/collection/catalog";
import { lookExtraObjects } from "shared/collection/looks";
import { BOT_MODELS } from "shared/content/generatedCollection";
import { describe, expect } from "./harness";

const ROW: BotRow = modelOf("scuttler_rustback");
const WALKER: BotRow = modelOf("walker_stomper");
const RARE_HEX = rarityOf("R").colorHex;
const SLOTS = new Set(["primary", "secondary", "trim", "glow", "glass"]);

/** The part count each family's plan builds. */
function expectedParts(row: BotRow): number {
	if (row.family === "walkers") return WALKER_PARTS;
	if (row.family === "orbiters") return ORBITER_PARTS;
	if (row.family === "haulers") return HAULER_PARTS;
	if (row.family === "driftlings") return DRIFTLING_PARTS;
	return FIXED_BOT_PARTS + fallbackLegs(row);
}

describe("primitive bot grammar", (it) => {
	it("builds every content model within 12 parts, rarity shell included", () => {
		for (const row of BOT_MODELS) {
			const spec = buildBotSpec(row, rarityOf("C").colorHex);
			const primaries = partsInSlot(spec, "primary").size();
			for (const tier of ["C", "U", "R", "E", "L"] as const) {
				expect(spec.size() + lookExtraObjects(tier, primaries) <= MAX_BOT_PARTS).toBe(true);
			}
			expect(spec.size()).toBe(expectedParts(row));
		}
	});
	it("covers all 25 models in 5 families (slice 5)", () => {
		expect(BOT_MODELS.size()).toBe(25);
		const families = new Set<string>();
		for (const row of BOT_MODELS) families.add(row.family);
		expect(families.size()).toBe(5);
	});
	it("gives Orbiters, Haulers and Driftlings their eyes in the glow slot and no legs", () => {
		for (const row of BOT_MODELS) {
			if (row.family === "scuttlers" || row.family === "walkers") continue;
			const spec = buildBotSpec(row, RARE_HEX);
			const glow = partsInSlot(spec, "glow");
			expect(glow.size() >= 1).toBe(true);
			for (const g of glow) expect(g.colorHex).toBe(RARE_HEX);
			expect(spec.filter((p) => string.match(p.name, "^Leg")[0] !== undefined).size()).toBe(0);
			const h = specHeight(spec);
			expect(h > row.heightStuds * 0.7 && h < row.heightStuds * 1.4).toBe(true);
		}
	});
	it("gives a Walker two legs with feet and one visor in the glow slot", () => {
		const spec = buildBotSpec(WALKER, RARE_HEX);
		expect(spec.size()).toBe(WALKER_PARTS);
		const glow = partsInSlot(spec, "glow");
		expect(glow.size()).toBe(1);
		expect(glow[0].colorHex).toBe(RARE_HEX);
		expect(spec.filter((p) => string.match(p.name, "^Leg")[0] !== undefined).size()).toBe(2);
		expect(spec.filter((p) => string.match(p.name, "^Foot")[0] !== undefined).size()).toBe(2);
		const h = specHeight(spec);
		expect(h > WALKER.heightStuds * 0.8 && h < WALKER.heightStuds * 1.3).toBe(true);
		// A Walker stands taller than a Scuttler of the same roster.
		expect(h > specHeight(buildBotSpec(ROW, RARE_HEX))).toBe(true);
	});
	it("uses only the five slots, with the row's colours", () => {
		for (const p of buildBotSpec(ROW, rarityOf("C").colorHex)) {
			expect(SLOTS.has(p.slot)).toBe(true);
			if (p.slot === "primary") expect(p.colorHex).toBe(ROW.primaryHex);
			if (p.slot === "secondary") expect(p.colorHex).toBe(ROW.secondaryHex);
			if (p.slot === "trim") expect(p.colorHex).toBe(ROW.trimHex);
		}
	});
	it("gives two eyes in the glow slot with the eye colour, revealed last", () => {
		const spec = buildBotSpec(ROW, RARE_HEX);
		const eyes = partsInSlot(spec, "glow");
		expect(eyes.size()).toBe(2);
		let maxOther = 0;
		for (const p of spec) if (p.slot !== "glow") maxOther = math.max(maxOther, p.revealOrder);
		for (const e of eyes) {
			expect(e.colorHex).toBe(RARE_HEX);
			expect(e.revealOrder > maxOther).toBe(true);
			// Eyes face -Z: in front of the body.
			expect(e.offset.z < 0).toBe(true);
		}
		expect(buildBotSpec(ROW, DIM_EYE_HEX)[spec.size() - 1].colorHex).toBe(DIM_EYE_HEX);
	});
	it("is about the row's height and scales with it", () => {
		const h = specHeight(buildBotSpec(ROW, DIM_EYE_HEX));
		expect(h > ROW.heightStuds * 0.8 && h < ROW.heightStuds * 1.3).toBe(true);
		const tall = specHeight(buildBotSpec({ ...ROW, heightStuds: ROW.heightStuds * 2 }, DIM_EYE_HEX));
		expect(math.abs(tall - 2 * h) < 0.001).toBe(true);
	});
	it("keeps every part above the base and every size positive", () => {
		for (const p of buildBotSpec(ROW, DIM_EYE_HEX)) {
			expect(p.size.x > 0 && p.size.y > 0 && p.size.z > 0).toBe(true);
			expect(p.offset.y >= 0).toBe(true);
		}
	});
	it("caps the legs it builds and refuses odd legs", () => {
		expect(buildBotSpec({ ...ROW, legs: 8 }, DIM_EYE_HEX).size()).toBe(FIXED_BOT_PARTS + MAX_FALLBACK_LEGS);
		expect(pcall(() => buildBotSpec({ ...ROW, legs: 3 }, DIM_EYE_HEX))[0]).toBe(false);
		expect(buildBotSpec({ ...ROW, legs: 2 }, DIM_EYE_HEX).size()).toBe(FIXED_BOT_PARTS + 2);
	});
	it("is deterministic", () => {
		const a = buildBotSpec(ROW, DIM_EYE_HEX);
		const b = buildBotSpec(ROW, DIM_EYE_HEX);
		expect(a.size()).toBe(b.size());
		a.forEach((p, i) => {
			expect(p.name).toBe(b[i].name);
			expect(p.offset.x).toBe(b[i].offset.x);
			expect(p.size.y).toBe(b[i].size.y);
		});
	});
	it("builds the scrap cluster prop with one glowing bit", () => {
		const spec = buildScrapClusterSpec();
		expect(spec.size() >= 2 && spec.size() <= 4).toBe(true);
		expect(partsInSlot(spec, "glow").size()).toBe(1);
	});
	it("builds the Capacitor Rig with two coils and one glowing ring (slice 3)", () => {
		const spec = buildCapacitorRigSpec();
		expect(spec.size() <= MAX_BOT_PARTS).toBe(true);
		const glow = partsInSlot(spec, "glow");
		expect(glow.size()).toBe(1);
		expect(glow[0].name).toBe("Ring");
		expect(spec.filter((p) => string.match(p.name, "^Coil")[0] !== undefined).size()).toBe(2);
		for (const p of spec) expect(SLOTS.has(p.slot)).toBe(true);
		expect(specHeight(spec) > 5).toBe(true);
	});
	it("builds the beacon mast with one glowing lamp on top (slice 12)", () => {
		const spec = buildBeaconMastSpec();
		expect(spec.size() <= MAX_BOT_PARTS).toBe(true);
		const glow = partsInSlot(spec, "glow");
		expect(glow.size()).toBe(1);
		expect(glow[0].name).toBe("Lamp");
		for (const p of spec) expect(SLOTS.has(p.slot)).toBe(true);
		const h = specHeight(spec);
		expect(h > 12 && h < 16).toBe(true);
		// The lamp is the top of the mast: the sparks rise from it.
		expect(glow[0].offset.y + glow[0].size.y / 2 >= h - 0.01).toBe(true);
	});
	it("builds the power cell with one cyan charge band (slice 3)", () => {
		const spec = buildPowerCellSpec();
		expect(spec.size() <= 4).toBe(true);
		expect(partsInSlot(spec, "glow").size()).toBe(1);
		// specHeight bounds rotated parts loosely, so allow a little over the 1.5-stud cell.
		expect(specHeight(spec) <= 2).toBe(true);
	});
});
