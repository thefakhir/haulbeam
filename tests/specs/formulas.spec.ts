// Spec for shared formulas, run in Lune through tests/lune/runner.luau.
// It also proves the harness: a path-alias import of a workspace package (index module),
// a baseUrl import from src/shared, a relative import inside the package, and RuntimeLib
// helpers (instanceof, try/catch).
import { placeholderHash } from "@haulbeam/rng";
import { wreckSeed } from "shared/formulas";
import { describe, expect } from "./harness";

class Marker {}

describe("wreckSeed", (it) => {
	it("is stable for the same inputs", () => {
		expect(wreckSeed(1, 0)).toBe(wreckSeed(1, 0));
	});
	it("matches the placeholder hash of the seed", () => {
		expect(wreckSeed(7, 0)).toBe(placeholderHash(7));
	});
	it("matches a fixed value", () => {
		// 7 xor 0x9e3779b9
		expect(wreckSeed(7, 0)).toBe(0x9e3779be);
	});
	it("differs between wreck indexes", () => {
		expect(wreckSeed(1, 0) !== wreckSeed(1, 1)).toBe(true);
	});
});

describe("runtime helpers in Lune", (it) => {
	it("supports instanceof", () => {
		expect(new Marker() instanceof Marker).toBe(true);
	});
	it("supports try/catch", () => {
		let caught = false;
		try {
			error("boom");
		} catch {
			caught = true;
		}
		expect(caught).toBe(true);
	});
});
