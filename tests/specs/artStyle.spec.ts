// Art part styling per bible slot (shared/art/style.ts), with the Lite form.
import { findPart, findPartForMesh, glowSafeHex, LITE_GLASS_HEX, PAINT_CEILING, PALE_GLOW_CEILING, paintSafeHex, styleForPart } from "shared/art/style";
import { ArtPart, SlotName } from "shared/generated/art";
import { describe, expect } from "./harness";

function part(slot: SlotName, alpha = 1, colorHex = "#123456"): ArtPart {
	return { name: `${slot}_x`, slot, colorHex, alpha };
}

function rgb(hex: string): [number, number, number] {
	const v = (i: number) => tonumber(hex.sub(2 + i * 2, 3 + i * 2), 16) ?? 0;
	return [v(0), v(1), v(2)];
}

describe("styleForPart", (it) => {
	it("maps each slot to its Roblox material (bible 3.1)", () => {
		expect(styleForPart(part("primary"), false).material).toBe("SmoothPlastic");
		expect(styleForPart(part("secondary"), false).material).toBe("SmoothPlastic");
		expect(styleForPart(part("trim"), false).material).toBe("Metal");
		expect(styleForPart(part("glow"), false).material).toBe("Neon");
		expect(styleForPart(part("glass"), false).material).toBe("Glass");
	});
	it("keeps the .glb colour on painted, trim and glow parts", () => {
		expect(styleForPart(part("primary"), false).colorHex).toBe("#123456");
		expect(styleForPart(part("glow"), true).colorHex).toBe("#123456");
	});
	it("makes opaque parts opaque", () => {
		expect(styleForPart(part("trim"), false).transparency).toBe(0);
	});
	it("gives glass the bible's 55% opacity when the .glb has none", () => {
		expect(math.abs(styleForPart(part("glass"), false).transparency - 0.45) < 1e-9).toBe(true);
	});
	it("uses the .glb's alpha for glass when it has one", () => {
		expect(math.abs(styleForPart(part("glass", 0.7), false).transparency - 0.3) < 1e-9).toBe(true);
	});
	it("turns glass into flat dark plastic in Lite mode", () => {
		const s = styleForPart(part("glass", 0.5), true);
		expect(s.material).toBe("SmoothPlastic");
		expect(s.colorHex).toBe(LITE_GLASS_HEX);
		expect(s.transparency).toBe(0);
	});
	it("never lets glow or glass cast shadows", () => {
		expect(styleForPart(part("glow"), false).castShadow).toBe(false);
		expect(styleForPart(part("glass"), false).castShadow).toBe(false);
		expect(styleForPart(part("primary"), false).castShadow).toBe(true);
	});
});

describe("findPart", (it) => {
	const parts = [part("primary"), part("glow")];
	it("finds a part by name", () => {
		expect(findPart(parts, "glow_x")?.slot).toBe("glow");
	});
	it("returns undefined for a name the .glb did not have", () => {
		expect(findPart(parts, "glow_x_Node")).toBe(undefined);
	});
});

// The importer names a MeshPart after the glTF mesh and its wrapper Model after the node (seen on
// TEST: robots arrive as MeshPart "glow_eyes" in Model "glow_eyes_Node", props as MeshPart
// "glow_ring_mesh" in Model "glow_ring"). art.ts lists node names; both shapes must match.
describe("findPartForMesh", (it) => {
	const parts = [part("primary"), part("glow")];
	it("matches a robot part by its own name (mesh named like its node)", () => {
		expect(findPartForMesh(parts, "glow_x", "glow_x_Node")?.slot).toBe("glow");
	});
	it("matches a prop part through its node wrapper (mesh named <node>_mesh)", () => {
		expect(findPartForMesh(parts, "glow_x_mesh", "glow_x")?.slot).toBe("glow");
		expect(findPartForMesh(parts, "primary_x_mesh", "primary_x")?.slot).toBe("primary");
	});
	it("matches through a wrapper that carries the _Node suffix", () => {
		expect(findPartForMesh(parts, "something_else", "primary_x_Node")?.slot).toBe("primary");
	});
	it("returns undefined when neither the part nor its wrapper is in the .glb", () => {
		expect(findPartForMesh(parts, "glow_x_mesh", "pad_dock.glb")).toBe(undefined);
		expect(findPartForMesh(parts, "glow_x_mesh", undefined)).toBe(undefined);
		expect(findPartForMesh(parts, "glow_x_mesh", "_Node")).toBe(undefined);
	});
});

describe("paint and glow ceilings", (it) => {
	it("caps near-white paint at the ceiling and keeps its tint", () => {
		const capped = paintSafeHex("#E6E2D6");
		const c = rgb(capped);
		expect(math.max(c[0], c[1], c[2]) <= math.floor(PAINT_CEILING * 255 + 0.5)).toBe(true);
		// Same order of channels (warm white stays warm): R >= G >= B, as in #E6E2D6.
		expect(c[0] >= c[1] && c[1] >= c[2]).toBe(true);
		expect(c[0] > c[2]).toBe(true);
	});
	it("leaves paint under the ceiling alone", () => {
		expect(paintSafeHex("#5C6680")).toBe("#5C6680");
		expect(paintSafeHex("#343a4e")).toBe("#343A4E");
	});
	it("caps pale glow, and leaves saturated glow (the beam cyan, gold, green) alone", () => {
		const pale = rgb(glowSafeHex("#B8C0CC"));
		expect(math.max(pale[0], pale[1], pale[2]) <= math.floor(PALE_GLOW_CEILING * 255 + 0.5)).toBe(true);
		expect(pale[2] > pale[0]).toBe(true);
		expect(glowSafeHex("#3FF0FF")).toBe("#3FF0FF");
		expect(glowSafeHex("#FFC23D")).toBe("#FFC23D");
		expect(glowSafeHex("#4ADE80")).toBe("#4ADE80");
	});
	it("applies the ceilings in styleForPart: paint capped, pale glow capped, glass untouched", () => {
		expect(styleForPart(part("primary", 1, "#E6E2D6"), false).colorHex).toBe(paintSafeHex("#E6E2D6"));
		expect(styleForPart(part("secondary", 1, "#F2ECFF"), false).colorHex).toBe(paintSafeHex("#F2ECFF"));
		expect(styleForPart(part("glow", 1, "#B8C0CC"), false).colorHex).toBe(glowSafeHex("#B8C0CC"));
		expect(styleForPart(part("glow", 1, "#3FF0FF"), false).colorHex).toBe("#3FF0FF");
		expect(styleForPart(part("glass", 0.5, "#EEEEEE"), false).colorHex).toBe("#EEEEEE");
	});
});
