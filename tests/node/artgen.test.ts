// Specs for tools/artgen.ts: the .glb reader, the asphalt id reader and the generated files.
// Run: scripts/test-file.sh tests/node/artgen.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { readAsphaltIds, readGlb, renderAll } from "../../tools/artgen";

const root = resolve(__dirname, "../..");

describe("readGlb", () => {
	it("reads parts, slots and palette colours from a restyled .glb", () => {
		const info = readGlb(readFileSync(join(root, "art/out/ship-beam-props/dock_platform.glb")), "dock_platform");
		assert.deepEqual(
			info.parts.map((p) => [p.name, p.slot, p.colorHex]),
			[
				["glow_deck_lines", "glow", "#3FF0FF"],
				["primary_rim", "primary", "#E6E2D6"],
				["secondary_deck", "secondary", "#343A4E"],
				["trim_under", "trim", "#1B1E2B"],
			],
		);
		assert.equal(info.min[1], 0);
	});
	it("matches the bounds measured on TEST for scuttler_rustback (3.059 x 2.5 x 3.127 studs)", () => {
		const info = readGlb(readFileSync(join(root, "art/out/robots/scuttler_rustback.glb")), "rustback");
		assert.ok(Math.abs(info.max[0] - info.min[0] - 3.059) < 0.002);
		assert.ok(Math.abs(info.max[1] - info.min[1] - 2.5) < 0.002);
		assert.ok(Math.abs(info.max[2] - info.min[2] - 3.127) < 0.002);
	});
	it("rejects a file that is not a .glb", () => {
		assert.throws(() => readGlb(Buffer.from("not a glb at all, just text"), "x"), /not a .glb/);
	});
});

describe("readAsphaltIds", () => {
	it("reads asphalt's flat Luau codegen", () => {
		const ids = readAsphaltIds(
			'local models = {\n\t["ship-beam-props/a.glb"] = "rbxassetid://123",\n\t["b/c.png"] = "rbxassetid://456",\n}\nreturn models\n',
		);
		assert.equal(ids.get("ship-beam-props/a.glb"), 123);
		assert.equal(ids.get("b/c.png"), 456);
		assert.equal(ids.size, 2);
	});
	it("ignores lines that are not ids", () => {
		assert.equal(readAsphaltIds("-- comment\nreturn {}\n").size, 0);
	});
});

describe("generated files", () => {
	it("are up to date with content/art.json5, the .glb files and art/ids", () => {
		for (const [rel, text] of renderAll(root)) {
			assert.equal(readFileSync(join(root, rel), "utf8"), text, `${rel} is stale; run scripts/content.sh`);
		}
	});
	it("are the same on a second run", () => {
		const a = renderAll(root);
		const b = renderAll(root);
		assert.deepEqual([...a.entries()], [...b.entries()]);
	});
	it("upload exactly the art.json5 list, with an expected price of 0 enforced by assets-sync.sh", () => {
		const toml = renderAll(root).get("asphalt.toml")!;
		assert.match(toml, /\[inputs\.models\]/);
		assert.match(toml, /ship-beam-props\/dock_platform\.glb/);
		assert.doesNotMatch(toml, /equirect/);
		const sync = readFileSync(join(root, "scripts/assets-sync.sh"), "utf8");
		assert.match(sync, /--expected-price 0 cloud/);
	});
});
