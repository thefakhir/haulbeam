// The Credits page (shared/ui/credits.ts) over the generated credits: CC-BY lines come first and
// carry title, author, source site, licence and modification note, with no web address (the game
// shows no off-platform links; the full lines with URLs are in CREDITS.md).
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
	it("shows the three CC-BY attribution lines with source, licence and modification note", () => {
		const lines = CREDITS[0].lines;
		expect(lines.size()).toBe(3);
		for (const line of lines) {
			expect(line.find(" by ", 1, true)[0] !== undefined).toBe(true);
			expect(line.find("poly.pizza", 1, true)[0] !== undefined).toBe(true);
			expect(line.find("licensed under CC BY 3.0", 1, true)[0] !== undefined).toBe(true);
			expect(line.find("Modified:", 1, true)[0] !== undefined).toBe(true);
		}
		expect(lines[0].find('"Anti-Gravity Drone" by Adam Marc Williams', 1, true)[0] !== undefined).toBe(true);
	});
	it("shows no web address anywhere on the page", () => {
		for (const s of CREDITS) {
			for (const l of [s.title, ...s.lines]) {
				const lower = l.lower();
				expect(lower.find("://", 1, true)[0]).toBe(undefined);
				expect(lower.find("http", 1, true)[0]).toBe(undefined);
				expect(lower.find("www.", 1, true)[0]).toBe(undefined);
				expect(lower.find("creativecommons", 1, true)[0]).toBe(undefined);
			}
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
