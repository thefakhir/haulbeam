// Spec for packages/rng. The compiled package must reproduce every golden vector written by the
// independent Python reference (tools/py/ref_rng.py), including the bit32-sensitive set.
// Run: scripts/test-file.sh tests/specs/rng.spec.ts
import {
	BASIS_POINTS_TOTAL,
	checkBasisPoints,
	hash32,
	mul32,
	pickIndex,
	pickWeighted,
	Rng,
	rollFromHash,
	seedState,
	toU32,
	xorshift32,
	ZERO_SEED_STATE,
} from "@haulbeam/rng";
import { describe, expect } from "./harness";
import { BIT32_EDGE, STANDARD } from "./rng-golden";

function hex(n: number): string {
	return string.format("0x%08X", n);
}

/** Fails unless `fn` raises an error. */
function expectError(fn: () => void) {
	const [ok] = pcall(fn);
	if (ok) {
		error("expected an error, but none was raised", 2);
	}
}

/** Compare two number lists element by element with a readable message. */
function expectList(label: string, got: ReadonlyArray<number>, want: ReadonlyArray<number>) {
	if (got.size() !== want.size()) {
		error(`${label}: expected ${want.size()} values, got ${got.size()}`, 2);
	}
	for (let i = 0; i < want.size(); i++) {
		if (got[i] !== want[i]) {
			error(`${label}: value ${i + 1} expected ${tostring(want[i])}, got ${tostring(got[i])}`, 2);
		}
	}
}

describe("golden: hash32", (it) => {
	for (const v of STANDARD.hash32) {
		it(`"${v.input}" -> ${hex(v.expected)}`, () => {
			expect(hash32(v.input)).toBe(v.expected);
		});
	}
});

describe("golden: xorshift32 sequences", (it) => {
	for (const v of STANDARD.sequences) {
		it(`seed ${v.seed}`, () => {
			const rng = new Rng(v.seed);
			const got = new Array<number>();
			for (let i = 0; i < v.outputs.size(); i++) {
				got.push(rng.nextU32());
			}
			expectList(`seed ${v.seed}`, got, v.outputs);
		});
	}
});

describe("golden: nextInt", (it) => {
	for (const v of STANDARD.nextInt) {
		it(`seed ${v.seed}, bound ${v.bound}`, () => {
			const rng = new Rng(v.seed);
			const got = new Array<number>();
			for (let i = 0; i < v.outputs.size(); i++) {
				got.push(rng.nextInt(v.bound));
			}
			expectList(`seed ${v.seed}`, got, v.outputs);
		});
	}
});

describe("golden: weighted pick", (it) => {
	for (const v of STANDARD.weighted) {
		it(`${v.table} roll ${v.roll} -> ${v.index}`, () => {
			expect(pickIndex(v.weights, v.roll)).toBe(v.index);
		});
	}
	for (const v of STANDARD.keyed) {
		it(`keyed "${v.key}" -> roll ${v.roll}, index ${v.index}`, () => {
			const roll = rollFromHash(hash32(v.key));
			expect(roll).toBe(v.roll);
			expect(pickIndex(v.weights, roll)).toBe(v.index);
		});
	}
	for (const v of STANDARD.picks) {
		it(`seeded picks, seed ${v.seed}, table ${v.table}`, () => {
			const rng = new Rng(v.seed);
			const entries = v.weights.map((weight, index) => ({ weight, index }));
			const got = new Array<number>();
			for (let i = 0; i < v.picks.size(); i++) {
				got.push(rng.pick(entries).index);
			}
			expectList(`seed ${v.seed}`, got, v.picks);
		});
	}
});

describe("golden bit32: hash32 of bytes >= 0x80", (it) => {
	for (const v of BIT32_EDGE.hash32) {
		it(`${v.input.size()} bytes -> ${hex(v.expected)}`, () => {
			expect(hash32(v.input)).toBe(v.expected);
		});
	}
});

describe("golden bit32: single xorshift32 steps", (it) => {
	for (const v of BIT32_EDGE.steps) {
		it(`${hex(v.state)} -> ${hex(v.next)}`, () => {
			expect(xorshift32(v.state)).toBe(v.next);
		});
	}
});

describe("golden bit32: seed normalisation", (it) => {
	for (const v of BIT32_EDGE.seeds) {
		it(`seed ${string.format("%.0f", v.seed)}`, () => {
			expect(seedState(v.seed)).toBe(v.state);
			expect(new Rng(v.seed).nextU32()).toBe(v.first);
		});
	}
});

describe("golden bit32: mul32", (it) => {
	for (const v of BIT32_EDGE.mul32) {
		it(`${hex(v.a)} * ${hex(v.b)}`, () => {
			expect(mul32(v.a, v.b)).toBe(v.expected);
		});
	}
});

describe("rng properties", (it) => {
	it("has at least 50 golden hash and generator outputs", () => {
		let n = STANDARD.hash32.size() + STANDARD.weighted.size() + STANDARD.keyed.size();
		for (const v of STANDARD.sequences) n += v.outputs.size();
		for (const v of STANDARD.nextInt) n += v.outputs.size();
		for (const v of STANDARD.picks) n += v.picks.size();
		expect(n >= 50).toBe(true);
	});
	it("replaces a zero seed so the generator never sticks at 0", () => {
		expect(seedState(0)).toBe(ZERO_SEED_STATE);
		expect(new Rng(0).getState()).toBe(ZERO_SEED_STATE);
		expect(xorshift32(0)).toBe(0);
	});
	it("continues a sequence from getState", () => {
		const a = new Rng(42);
		a.nextU32();
		a.nextU32();
		const b = new Rng(a.getState());
		expect(b.nextU32()).toBe(a.nextU32());
	});
	it("keeps nextFloat in [0, 1)", () => {
		const rng = new Rng(9);
		for (let i = 0; i < 1000; i++) {
			const f = rng.nextFloat();
			expect(f >= 0 && f < 1).toBe(true);
		}
	});
	it("keeps nextBasisPoints in [0, 10000)", () => {
		const rng = new Rng(10);
		for (let i = 0; i < 1000; i++) {
			const r = rng.nextBasisPoints();
			expect(r >= 0 && r < BASIS_POINTS_TOTAL && r % 1 === 0).toBe(true);
		}
	});
	it("wraps negative and large seeds like Python's % 2**32", () => {
		expect(toU32(-1)).toBe(0xffffffff);
		expect(toU32(4294967296 + 3)).toBe(3);
	});
	it("rejects seeds that are not exact integers", () => {
		expectError(() => toU32(1.5));
		expectError(() => toU32(0 / 0));
		expectError(() => toU32(math.huge));
		expectError(() => new Rng(2 ** 54));
	});
	it("rejects bad nextInt bounds", () => {
		const rng = new Rng(1);
		expectError(() => rng.nextInt(0));
		expectError(() => rng.nextInt(2.5));
		expectError(() => rng.nextInt(4294967296 + 1));
	});
});

describe("basis-point tables", (it) => {
	it("accepts a table that sums to 10,000", () => {
		expect(checkBasisPoints([3700, 1800, 1800, 1500, 1200])).toBe(undefined);
		expect(checkBasisPoints([10000, 0])).toBe(undefined);
	});
	it("rejects a sum other than 10,000", () => {
		expect(checkBasisPoints([5000, 4999]) !== undefined).toBe(true);
		expect(checkBasisPoints([5000, 5001]) !== undefined).toBe(true);
	});
	it("rejects an empty table", () => {
		expect(checkBasisPoints([]) !== undefined).toBe(true);
	});
	it("rejects fractional, negative and oversized weights", () => {
		expect(checkBasisPoints([5000.5, 4999.5]) !== undefined).toBe(true);
		expect(checkBasisPoints([-1, 10001]) !== undefined).toBe(true);
		expect(checkBasisPoints([0 / 0, 10000]) !== undefined).toBe(true);
	});
	it("pickIndex errors on an invalid table or roll", () => {
		expectError(() => pickIndex([5000, 4000], 0));
		expectError(() => pickIndex([10000], -1));
		expectError(() => pickIndex([10000], 10000));
		expectError(() => pickIndex([10000], 0.5));
	});
	it("never picks a zero-weight entry", () => {
		const entries = [
			{ weight: 0, name: "never" },
			{ weight: 10000, name: "always" },
			{ weight: 0, name: "never" },
		];
		for (let roll = 0; roll < BASIS_POINTS_TOTAL; roll += 37) {
			expect(pickWeighted(entries, roll).name).toBe("always");
		}
	});
	it("gives each entry exactly its weight in rolls", () => {
		const weights = [3700, 1800, 1800, 1500, 1200];
		const counts = [0, 0, 0, 0, 0];
		for (let roll = 0; roll < BASIS_POINTS_TOTAL; roll++) {
			counts[pickIndex(weights, roll)] += 1;
		}
		expectList("counts", counts, weights);
	});
});
