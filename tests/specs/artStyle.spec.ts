// Art part styling per bible slot (shared/art/style.ts), with the Lite form.
import { findPart, findPartForMesh, LITE_GLASS_HEX, styleForPart } from "shared/art/style";
import { ArtPart, SlotName } from "shared/generated/art";
import { describe, expect } from "./harness";

function part(slot: SlotName, alpha = 1): ArtPart {
	return { name: `${slot}_x`, slot, colorHex: "#123456", alpha };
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
