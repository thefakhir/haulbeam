// The space suit's reference body is written twice: art/design/suit-rig.json (read by the Blender
// script that models the suit) and src/shared/suit/rig.ts (read by the game to fit it). This checks
// they agree, and that the exported suit_kit.glb has exactly the pieces the game expects.
// Run: scripts/test-file.sh tests/node/suitRig.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { readGlb } from "../../tools/artgen";
import { SUIT_PIECES, SUIT_RIG } from "../../src/shared/suit/rig";

const root = resolve(__dirname, "../..");
const rig = JSON.parse(readFileSync(join(root, "art/design/suit-rig.json"), "utf8")) as {
	anchors: Record<string, { part: string; centre: number[]; size: number[] }>;
	pieces: Record<string, string>;
};

describe("suit rig", () => {
	it("has the same anchors in the JSON and in rig.ts", () => {
		const fromTs = Object.fromEntries(
			Object.entries(SUIT_RIG).map(([k, a]) => [k, { part: a.part, centre: [...a.centre], size: [...a.size] }]),
		);
		assert.deepEqual(fromTs, rig.anchors);
	});
	it("has the same pieces and anchors in the JSON and in rig.ts", () => {
		const fromTs = Object.fromEntries(SUIT_PIECES.map((p) => [p.name, p.anchor]));
		assert.deepEqual(fromTs, rig.pieces);
	});
	it("matches the mesh objects of suit_kit.glb, one slot each", () => {
		const info = readGlb(readFileSync(join(root, "art/out/ship-beam-props/suit_kit.glb")), "suit_kit");
		assert.deepEqual(info.parts.map((p) => p.name).sort(), SUIT_PIECES.map((p) => p.name).sort());
		for (const p of info.parts) assert.equal(p.slot, p.name.split("_")[0]);
	});
});
