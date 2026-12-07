// Placing art: facing fix, scale to a hitbox, centring and the wreck look pick (shared/art/fit.ts).
import { boundsCentre, fitScale, IMPORT_FACING_FIX_DEGREES, pickLook } from "shared/art/fit";
import { WRECK_TYPE_IDS } from "shared/content/generated";
import { ART_MODELS, WRECK_LOOKS } from "shared/generated/art";
import { describe, expect } from "./harness";

const near = (a: number, b: number) => math.abs(a - b) < 1e-9;

describe("IMPORT_FACING_FIX_DEGREES", (it) => {
	it("is a half turn, as measured on TEST (the importer turns .glb files around)", () => {
		expect(IMPORT_FACING_FIX_DEGREES).toBe(180);
	});
});

describe("fitScale", (it) => {
	it("fits the tightest axis", () => {
		const s = fitScale({ x: -2, y: 0, z: -1 }, { x: 2, y: 2, z: 1 }, { x: 4, y: 4, z: 4 });
		expect(near(s, 1)).toBe(true);
		const t = fitScale({ x: -4, y: 0, z: -1 }, { x: 4, y: 2, z: 1 }, { x: 4, y: 4, z: 4 });
		expect(near(t, 0.5)).toBe(true);
	});
	it("lets the mesh overhang by the slack", () => {
		const s = fitScale({ x: -4, y: 0, z: -1 }, { x: 4, y: 2, z: 1 }, { x: 4, y: 4, z: 4 }, 1.5);
		expect(near(s, 0.75)).toBe(true);
	});
	it("returns 1 for a flat or empty model", () => {
		expect(fitScale({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 1 }, { x: 4, y: 4, z: 4 })).toBe(1);
	});
	it("shrinks the 7-stud hull window to the 4 x 2 x 3 wreck hitbox", () => {
		const m = ART_MODELS.hull_fragment_window;
		const s = fitScale(m.boundsMin, m.boundsMax, { x: 4, y: 2, z: 3 }, 1.3);
		expect(s > 0 && s < 1).toBe(true);
		expect((m.boundsMax.y - m.boundsMin.y) * s <= 2 * 1.3 + 1e-9).toBe(true);
	});
});

describe("boundsCentre", (it) => {
	it("is the middle of the box", () => {
		const c = boundsCentre({ x: -2, y: 0, z: -4 }, { x: 4, y: 2, z: 0 });
		expect(near(c.x, 1) && near(c.y, 1) && near(c.z, -2)).toBe(true);
	});
});

describe("pickLook", (it) => {
	const looks = WRECK_LOOKS.hull_fragment;
	it("has looks for the slice-1 wreck type", () => {
		expect(looks !== undefined && looks.size() >= 2).toBe(true);
	});
	it("is the same for the same wreck id", () => {
		expect(pickLook("w12", looks)).toBe(pickLook("w12", looks));
	});
	it("always picks one of the looks", () => {
		for (let i = 0; i < 50; i++) {
			const k = pickLook(`wreck-${i}`, looks);
			expect(k !== undefined && looks.includes(k)).toBe(true);
		}
	});
	it("uses more than one look across many wrecks", () => {
		const seen = new Set<string>();
		for (let i = 0; i < 50; i++) seen.add(pickLook(`wreck-${i}`, looks) ?? "");
		expect(seen.size() > 1).toBe(true);
	});
	it("gives every wreck type at least one look (slice 3's typed wrecks)", () => {
		for (const id of WRECK_TYPE_IDS) {
			const l = WRECK_LOOKS[id];
			expect(l !== undefined && l.size() >= 1).toBe(true);
		}
	});
	it("returns undefined with no looks", () => {
		expect(pickLook("w1", [])).toBe(undefined);
	});
});
