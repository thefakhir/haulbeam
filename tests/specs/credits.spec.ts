// The Credits page (shared/ui/credits.ts) over the generated credits: CC-BY lines come first and
// are shown in full.
import { CREDITS } from "shared/generated/art";
import { creditRows, SETTINGS_PAGES } from "shared/ui/credits";
import { describe, expect } from "./harness";

describe("creditRows", (it) => {
	it("puts each section title before its lines, in order", () => {
		const rows = creditRows([
			{ title: "A", lines: ["a1", "a2"] },
			{ title: "B", lines: ["b1"] },
		]);
		expect(rows.size()).toBe(5);
		expect(rows[0].kind).toBe("title");
		expect(rows[0].text).toBe("A");
		expect(rows[2].text).toBe("a2");
		expect(rows[3].text).toBe("B");
	});
	it("leaves out empty sections", () => {
		expect(creditRows([{ title: "Empty", lines: [] }]).size()).toBe(0);
	});
});

describe("generated credits", (it) => {
	it("starts with the CC-BY attribution section", () => {
		expect(CREDITS[0].title).toBe("Attribution (CC BY)");
	});
	it("shows the three CC-BY attribution lines in full", () => {
		const lines = CREDITS[0].lines;
		expect(lines.size()).toBe(3);
		for (const line of lines) {
			expect(line.find("licensed under CC BY", 1, true)[0] !== undefined).toBe(true);
			expect(line.find("https://", 1, true)[0] !== undefined).toBe(true);
		}
	});
	it("credits the CC0 packs too", () => {
		let kenney = false;
		for (const s of CREDITS) for (const l of s.lines) if (l.find("Kenney", 1, true)[0] !== undefined) kenney = true;
		expect(kenney).toBe(true);
	});
	it("has Credits as a Settings page", () => {
		expect(SETTINGS_PAGES.includes("credits")).toBe(true);
	});
});
