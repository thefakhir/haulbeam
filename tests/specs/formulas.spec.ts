// Spec for shared formulas, run in Lune through tests/lune/runner.luau.
// It also proves the harness: a path-alias import of a workspace package (index module),
// a baseUrl import from src/shared, a relative import inside the package, and RuntimeLib
// helpers (instanceof, try/catch).
import { hash32 } from "@haulbeam/rng";
import { wreckSeed } from "shared/formulas";
import { describe, expect } from "./harness";

class Marker {}

describe("wreckSeed", (it) => {
	it("is stable for the same inputs", () => {
		expect(wreckSeed(1, 0)).toBe(wreckSeed(1, 0));
	});
	it("is hash32 of its key string", () => {
		expect(wreckSeed(7, 0)).toBe(hash32("wreck:7:0"));
	});
	it("matches fixed values from the Python reference", () => {
		// hash32 in tools/py/ref_rng.py: "wreck:7:0" and "wreck:4294967295:0" (seed -1 wrapped).
		expect(wreckSeed(7, 0)).toBe(0x0ace6410);
		expect(wreckSeed(-1, 0)).toBe(0xf07bd354);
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
