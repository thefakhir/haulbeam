// Guards the menu rail (src/client/ui/MenuRail.ts): menu panels open and close only through it, so
// at most one is open and the open menu's button stays lit. The test reads every client source file
// and fails on any `.Visible =` write that is not on the list below. A menu module that shows or
// hides its own panel (a button handler flipping panel.Visible, a setVisible or setOpen helper)
// therefore fails here.
//
// Adding a menu panel: do not write its Visible at all. Register it with one call and use the handle:
//   const menu = registerMenu({ id: "shop", order: 50, label: "SHOP", panel: frame, onOpen: refresh });
//   menu.open(); menu.close(); menu.toggle();
// Adding HUD that is NOT a menu (a toast, a prompt that follows the player, a bar): add its file
// and the receiver of the write to ALLOWED with the reason it does not go through the rail.
//
// Run: scripts/test-file.sh tests/node/menuRail.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";

const root = resolve(__dirname, "../..");
const clientDir = join(root, "src/client");
const fixtures = join(__dirname, "fixtures/menuRail");

/** The rail itself, which owns every menu panel's Visible. */
const RAIL_FILE = "src/client/ui/MenuRail.ts";

/** Visible writes that are not menu panels: file -> receiver -> why. */
const ALLOWED: Record<string, Record<string, string>> = {
	"src/client/ui/DailyHud.ts": {
		top: "the Daily Derelict run panel, HUD that steps aside while a menu is open",
		debugText: "the Daily Derelict TEST debug overlay, HUD that steps aside while a menu is open",
		boltLine: "BOLT-9's line during a Daily Derelict run, HUD that steps aside while a menu is open",
	},
	"src/client/ui/DriveMeter.ts": { panel: "the Salvage Drive meter, HUD that steps aside while a menu or the guide shows" },
	"src/client/ui/RareFeed.ts": {
		panel: "the rare-catch feed, HUD that steps aside while a menu, the guide or the Daily results card shows",
	},
	"src/client/ui/WeatherBar.ts": {
		rows: "the weather bar's full rows, shown in the full layout mode",
		compact: "the weather bar's compact line, shown in the compact layout mode",
		row: "one weather row, shown only when the layout has an item for it",
	},
	"src/client/ui/DockPanel.ts": {
		dialog: "the evict confirm, a modal over the HUD; closing the MY DOCK menu hides it too",
	},
	"src/client/ui/CapacitorPrompt.ts": { panel: "a world prompt shown while the player stands near the Capacitor Rig" },
	"src/client/ui/OfflineClaim.ts": { panel: "a one-off popup for the offline Scrap claim, shown on join" },
	"src/client/ui/Settings.ts": {
		page: "the tab pages inside the Settings panel, not the panel",
		content: "a tab page inside the Settings panel, hidden until its tab is picked",
	},
	"src/client/ui/TensionBar.ts": { panel: "the tension bar follows the tow, it is not a menu" },
	"src/client/ui/TutorialGuide.ts": {
		panel: "the tutorial's step card follows the tutorial state",
		hint: "a line inside the tutorial card",
		arrow: "the guide's pointer at the UPGRADES rail button in the upgrade step, hidden while a menu is open",
	},
	"src/client/firstSessionClient.ts": {
		banner: "the Decommission notice, HUD that follows a server attribute and steps aside while a menu is open",
	},
	"src/client/zoneClient.ts": { l: "the short result line after a zone purchase" },
};

export interface VisibleWrite {
	readonly line: number;
	readonly receiver: string;
}

/** Every `x.Visible = ...` assignment in the source (comparisons `==` and `===` are skipped). */
export function visibleWrites(source: string): VisibleWrite[] {
	const out: VisibleWrite[] = [];
	const lines = source.split("\n");
	lines.forEach((text, i) => {
		const code = text.replace(/\/\/.*$/, "");
		for (const m of code.matchAll(/([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.Visible\s*=(?!=)/g)) {
			out.push({ line: i + 1, receiver: m[1] ?? "" });
		}
	});
	return out;
}

/** The writes in a file that are neither in the rail nor on the list. */
export function violations(file: string, source: string): string[] {
	if (file === RAIL_FILE) return [];
	const allowed = ALLOWED[file] ?? {};
	return visibleWrites(source)
		.filter((w) => allowed[w.receiver] === undefined)
		.map((w) => `${file}:${w.line} writes ${w.receiver}.Visible`);
}

function clientFiles(dir: string): string[] {
	const out: string[] = [];
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		const p = join(dir, e.name);
		if (e.isDirectory()) out.push(...clientFiles(p));
		else if (/\.tsx?$/.test(e.name)) out.push(p);
	}
	return out;
}

describe("menu panels open and close only through the menu rail", () => {
	it("finds no Visible write outside the rail that is not on the list", () => {
		const found: string[] = [];
		for (const p of clientFiles(clientDir)) {
			found.push(...violations(relative(root, p).split("\\").join("/"), readFileSync(p, "utf8")));
		}
		assert.deepEqual(
			found,
			[],
			"Register menu panels with registerMenu (src/client/ui/MenuRail.ts) and use the handle's " +
				"open/close/toggle; HUD that is not a menu goes on the ALLOWED list in this test with a reason.",
		);
	});

	it("keeps every listed entry in use, so the list does not go stale", () => {
		for (const file of Object.keys(ALLOWED)) {
			const source = readFileSync(join(root, file), "utf8");
			const receivers = new Set(visibleWrites(source).map((w) => w.receiver));
			for (const r of Object.keys(ALLOWED[file] ?? {})) {
				assert.ok(receivers.has(r), `${file} no longer writes ${r}.Visible: drop it from ALLOWED`);
			}
		}
	});

	// The four menus as they were before the rail: each showed or hid its own panel in a different
	// way, and each must be caught.
	const before: Array<[string, string, string]> = [
		["UpgradesShop.ts.txt", "src/client/ui/UpgradesShop.ts", "panel"],
		["OddsViewer.ts.txt", "src/client/ui/OddsViewer.ts", "frame"],
		["Settings.ts.txt", "src/client/ui/Settings.ts", "panel"],
		["zoneClient.ts.txt", "src/client/zoneClient.ts", "panelHolder"],
	];
	for (const [fixture, file, receiver] of before) {
		it(`catches the self-toggling menu in the old ${file}`, () => {
			const found = violations(file, readFileSync(join(fixtures, fixture), "utf8"));
			assert.ok(
				found.some((v) => v.endsWith(`writes ${receiver}.Visible`)),
				`expected a violation on ${receiver}.Visible, got: ${found.join("; ")}`,
			);
		});
	}

	it("reads assignments, not comparisons or comments", () => {
		const src = ["if (a.Visible === true) {}", "// panel.Visible = true", "x.y.Visible = false", "b.Visible == c"].join("\n");
		assert.deepEqual(
			visibleWrites(src).map((w) => w.receiver),
			["x.y"],
		);
	});
});
