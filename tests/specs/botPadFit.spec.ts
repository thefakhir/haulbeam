// Bots on dock pads (shared/collection/padFit): every model at every size stays inside the pad
// grid, for the uploaded mesh (its committed bounds) and for the primitive fallback, and a bigger
// size always draws a bigger bot.
// Run: scripts/test-file.sh tests/specs/botPadFit.spec.ts
import { DIM_EYE_HEX, PartSpec, buildBotSpec } from "@haulbeam/primitive-bot-grammar";
import { MAX_BOT_FOOTPRINT_STUDS, PAD_GAP_STUDS, botDisplayScale, sizeScale } from "shared/collection/padFit";
import { DOCK } from "shared/content/generated";
import { BOT_MODELS, SIZES } from "shared/content/generatedCollection";
import { ART_MODELS, ArtModelKey } from "shared/generated/art";
import { describe, expect } from "./harness";

const EPS = 1e-6;

/** The fallback's larger side on X or Z, bounding rotated parts loosely by their largest side. */
function specFootprint(spec: ReadonlyArray<PartSpec>): number {
	let x = 0;
	let z = 0;
	for (const p of spec) {
		const rotated = p.rotationDeg.x !== 0 || p.rotationDeg.y !== 0 || p.rotationDeg.z !== 0;
		const big = math.max(p.size.x, p.size.y, p.size.z) / 2;
		x = math.max(x, math.abs(p.offset.x) + (rotated ? big : p.size.x / 2));
		z = math.max(z, math.abs(p.offset.z) + (rotated ? big : p.size.z / 2));
	}
	return 2 * math.max(x, z);
}

/** The mesh's larger side on X or Z, from the committed .glb bounds; undefined with no mesh. */
function meshFootprint(id: string): number | undefined {
	if (!(id in ART_MODELS)) return undefined;
	const art = ART_MODELS[id as ArtModelKey];
	return math.max(art.boundsMax.x - art.boundsMin.x, art.boundsMax.z - art.boundsMin.z);
}

function footprints(): Array<{ readonly name: string; readonly footprint: number }> {
	const out = new Array<{ name: string; footprint: number }>();
	for (const row of BOT_MODELS) {
		const mesh = meshFootprint(row.id);
		if (mesh !== undefined) out.push({ name: `${row.id} mesh`, footprint: mesh });
		out.push({ name: `${row.id} fallback`, footprint: specFootprint(buildBotSpec(row, DIM_EYE_HEX)) });
	}
	return out;
}

const SORTED_SIZES = [...SIZES].sort((a, b) => a.multiplierBp < b.multiplierBp);

describe("bot pad fit", (it) => {
	it("leaves a gap inside the pad spacing", () => {
		expect(MAX_BOT_FOOTPRINT_STUDS).toBe(DOCK.padSpacingStuds - PAD_GAP_STUDS);
		expect(MAX_BOT_FOOTPRINT_STUDS > 0).toBe(true);
	});
	it("keeps every model and size within the pad spacing", () => {
		for (const f of footprints()) {
			for (const s of SIZES) {
				const drawn = f.footprint * botDisplayScale(s.multiplierBp, f.footprint);
				if (!(drawn <= MAX_BOT_FOOTPRINT_STUDS + EPS)) {
					error(`${f.name} at ${s.id} is ${drawn} studs across, over ${MAX_BOT_FOOTPRINT_STUDS}`);
				}
			}
		}
	});
	it("draws a bigger bot for every bigger size", () => {
		for (const f of footprints()) {
			for (let i = 1; i < SORTED_SIZES.size(); i++) {
				const lower = botDisplayScale(SORTED_SIZES[i - 1].multiplierBp, f.footprint);
				const upper = botDisplayScale(SORTED_SIZES[i].multiplierBp, f.footprint);
				if (!(upper > lower)) error(`${f.name}: ${SORTED_SIZES[i].id} is not bigger than the size below`);
			}
		}
	});
	it("keeps the true size scale for a bot that fits at the largest size", () => {
		for (const s of SIZES) expect(botDisplayScale(s.multiplierBp, 2)).toBe(sizeScale(s.multiplierBp));
	});
	it("leaves sizes up to Standard alone when the model fits at scale 1", () => {
		// 6.84 studs (the Plate Bug mesh) fits at 1 but not at Colossal.
		expect(botDisplayScale(6000, 6.84)).toBe(0.6);
		expect(botDisplayScale(10000, 6.84)).toBe(1);
		expect(math.abs(botDisplayScale(22000, 6.84) * 6.84 - MAX_BOT_FOOTPRINT_STUDS) < EPS).toBe(true);
	});
	it("shrinks every size alike for a model too wide even at scale 1", () => {
		const wide = MAX_BOT_FOOTPRINT_STUDS * 1.5;
		const tiny = botDisplayScale(6000, wide, MAX_BOT_FOOTPRINT_STUDS, 22000);
		const colossal = botDisplayScale(22000, wide, MAX_BOT_FOOTPRINT_STUDS, 22000);
		expect(math.abs(colossal * wide - MAX_BOT_FOOTPRINT_STUDS) < EPS).toBe(true);
		expect(math.abs(tiny / colossal - 6000 / 22000) < EPS).toBe(true);
	});
	it("falls back to the plain size scale for a model with no footprint", () => {
		expect(botDisplayScale(13000, 0)).toBe(1.3);
	});
});
