// Odds viewer data: built from the same tables the roller uses, every section sums to 100%, and
// the text is formatted with integer math.
import { PARTS_TOTAL, formatMultiplier, formatOneIn, formatPercent, oddsViewerData } from "shared/collection/odds";
import { RollTables, baseRollTableSource, baseTables } from "shared/collection/tables";
import { RARITIES, SIZES, VARIANTS } from "shared/content/generatedCollection";
import { describe, expect } from "./harness";

const TABLES = baseTables("dock_ring");
const DATA = oddsViewerData(TABLES);

function section(title: string) {
	for (const s of DATA.sections) if (s.title === title) return s;
	error(`no section ${title}`);
}

describe("oddsViewerData", (it) => {
	it("has rarity, bots, size and variant sections", () => {
		expect(DATA.sections.size()).toBe(4);
		expect(section("Rarity").rows.size()).toBe(RARITIES.size());
		expect(section("Bots").rows.size()).toBe(10);
		expect(section("Size").rows.size()).toBe(SIZES.size());
		expect(section("Variant").rows.size()).toBe(VARIANTS.size());
	});
	it("shows exactly the roller's table weights", () => {
		const rarity = section("Rarity").rows;
		RARITIES.forEach((r, i) => {
			expect(rarity[i].id).toBe(r.id);
			expect(rarity[i].parts).toBe(r.weight * 10000);
		});
		SIZES.forEach((s, i) => expect(section("Size").rows[i].parts).toBe(s.weight * 10000));
		VARIANTS.forEach((v, i) => expect(section("Variant").rows[i].parts).toBe(v.weight * 10000));
	});
	it("matches what the default table source gives the roller", () => {
		const fromSource = oddsViewerData(baseRollTableSource.tablesFor({ zone: "dock_ring", now: 0 }));
		const a = fromSource.sections[1].rows;
		const b = section("Bots").rows;
		expect(a.size()).toBe(b.size());
		for (let i = 0; i < a.size(); i++) {
			expect(a[i].id).toBe(b[i].id);
			expect(a[i].parts).toBe(b[i].parts);
		}
	});
	it("every section sums to 100%", () => {
		for (const s of DATA.sections) {
			let total = 0;
			for (const r of s.rows) total += r.parts;
			expect(total).toBe(PARTS_TOTAL);
		}
	});
	it("labels bots with their family and rarity colour", () => {
		const strider = section("Bots").rows.find((r) => r.id === "walker_strider");
		expect(strider?.detail).toBe("Walkers");
		expect(strider?.colorHex).toBe("#FFC23D");
		expect(strider?.percentText).toBe("0.25%");
		expect(strider?.oneInText).toBe("1 in 400");
	});
	it("shows Prototype as 1 in 500 with its multiplier", () => {
		const proto = section("Variant").rows.find((r) => r.id === "prototype");
		expect(proto?.percentText).toBe("0.20%");
		expect(proto?.oneInText).toBe("1 in 500");
		expect(proto?.detail).toBe("x2.0");
	});
	it("leaves out zero-weight rows and passes the label through", () => {
		const t: RollTables = {
			...TABLES,
			variants: [
				{ id: "standard", weight: 10000 },
				{ id: "prototype", weight: 0 },
			],
			label: "Tutorial bonus",
		};
		const d = oddsViewerData(t);
		expect(d.label).toBe("Tutorial bonus");
		expect(d.sections[3].rows.size()).toBe(1);
	});
});

describe("odds formatting", (it) => {
	it("formats percentages to two decimals, rounding half up", () => {
		expect(formatPercent(PARTS_TOTAL)).toBe("100.00%");
		expect(formatPercent(6000 * 10000)).toBe("60.00%");
		expect(formatPercent(20 * 10000)).toBe("0.20%");
		expect(formatPercent(5000)).toBe("0.01%");
		expect(formatPercent(4999)).toBe("<0.01%");
		expect(formatPercent(0)).toBe("0.00%");
		expect(formatPercent(123456)).toBe("0.12%");
	});
	it("gives 1 in N only below 1%", () => {
		expect(formatOneIn(100 * 10000)).toBe(undefined);
		expect(formatOneIn(99 * 10000)).toBe("1 in 101");
		expect(formatOneIn(1)).toBe("1 in 100000000");
	});
	it("formats multipliers", () => {
		expect(formatMultiplier(6000)).toBe("x0.6");
		expect(formatMultiplier(10000)).toBe("x1.0");
		expect(formatMultiplier(22000)).toBe("x2.2");
	});
});
