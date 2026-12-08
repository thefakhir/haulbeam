// The menu rail's rules (shared/ui/menuRail.ts): one panel open at a time, a second press closes,
// the close hint, and the layout keeping panels clear of the Scrap counter and tension bar.
import {
	closeHint,
	closeMenu,
	fitPanel,
	HINT_OPENS,
	MIN_PANEL_SCALE,
	openMenu,
	overlaps,
	panelArea,
	pressMenu,
	RAIL,
	railRects,
	railSizes,
	railViewHeight,
	Rect,
	showHint,
} from "shared/ui/menuRail";
import { describe, expect } from "./harness";

describe("pressMenu", (it) => {
	it("opens a menu when none is open", () => {
		const c = pressMenu(undefined, "odds");
		expect(c.open).toBe("odds");
		expect(c.show).toBe("odds");
		expect(c.hide).toBe(undefined);
	});
	it("closes the open menu and opens the pressed one", () => {
		const c = pressMenu("odds", "upgrades");
		expect(c.open).toBe("upgrades");
		expect(c.hide).toBe("odds");
		expect(c.show).toBe("upgrades");
	});
	it("closes the open menu when its own button is pressed again", () => {
		const c = pressMenu("odds", "odds");
		expect(c.open).toBe(undefined);
		expect(c.hide).toBe("odds");
		expect(c.show).toBe(undefined);
	});
	it("never leaves two menus open over a run of presses", () => {
		let open: string | undefined;
		let shown = 0;
		for (const id of ["a", "b", "b", "c", "a", "a", "a"]) {
			const c = pressMenu(open, id);
			if (c.hide !== undefined) shown -= 1;
			if (c.show !== undefined) shown += 1;
			open = c.open;
			expect(shown <= 1).toBe(true);
			expect(shown === (open === undefined ? 0 : 1)).toBe(true);
		}
		expect(open).toBe("a");
	});
});

describe("openMenu and closeMenu", (it) => {
	it("openMenu on the open menu changes nothing", () => {
		const c = openMenu("shop", "shop");
		expect(c.open).toBe("shop");
		expect(c.hide).toBe(undefined);
		expect(c.show).toBe(undefined);
	});
	it("openMenu closes the other menu first", () => {
		const c = openMenu("shop", "exchange");
		expect(c.hide).toBe("shop");
		expect(c.show).toBe("exchange");
	});
	it("closeMenu with no id closes whatever is open (X, Escape, B)", () => {
		const c = closeMenu("settings");
		expect(c.open).toBe(undefined);
		expect(c.hide).toBe("settings");
	});
	it("closeMenu with another menu's id leaves the open one alone", () => {
		const c = closeMenu("settings", "exchange");
		expect(c.open).toBe("settings");
		expect(c.hide).toBe(undefined);
	});
	it("closeMenu with nothing open does nothing", () => {
		const c = closeMenu(undefined);
		expect(c.open).toBe(undefined);
		expect(c.hide).toBe(undefined);
	});
});

describe("close hint", (it) => {
	it("names the input the player is using", () => {
		expect(closeHint("keyboard")).toBe("Click again to close");
		expect(closeHint("touch")).toBe("Tap again to close");
		expect(closeHint("gamepad")).toBe("Press B to close");
	});
	it("shows the first few opens, then only on hover", () => {
		expect(showHint(1, false)).toBe(true);
		expect(showHint(HINT_OPENS, false)).toBe(true);
		expect(showHint(HINT_OPENS + 1, false)).toBe(false);
		expect(showHint(HINT_OPENS + 1, true)).toBe(true);
	});
});

// The fixed HUD at the top centre (client/ui/ScrapCounter.ts and TensionBar.ts).
function topHud(w: number): Rect[] {
	return [
		{ x: w / 2 - 115, y: 8, w: 230, h: 64 },
		{ x: w / 2 - 130, y: 80, w: 260, h: 30 },
	];
}

// Desktop, a 16:9 laptop, a landscape phone under the new Roblox top bar, and a small phone.
const VIEWPORTS = [
	{ w: 1920, h: 1020 },
	{ w: 1280, h: 664 },
	{ w: 844, h: 332 },
	{ w: 640, h: 324 },
];
// Unscaled panel sizes on a screen: Upgrades (fixed), Odds (70% of the height), Settings (60% x
// 70%, between 300 x 260 and 760 x 640) and Zones (80% of the height plus the title band).
function panels(v: { w: number; h: number }): Array<{ w: number; h: number }> {
	return [
		{ w: 360, h: 302 },
		{ w: 340, h: 0.7 * v.h },
		{ w: math.clamp(0.6 * v.w, 300, 760), h: math.clamp(0.7 * v.h, 260, 640) },
		{ w: 300, h: 0.8 * v.h + 52 },
	];
}

describe("layout", (it) => {
	it("keeps rail buttons at least 44 px high and inside the screen for six menus", () => {
		for (const v of VIEWPORTS) {
			const rects = railRects(v, 6, 2);
			for (const r of rects) {
				expect(r.h >= 44).toBe(true);
				expect(r.y >= 0).toBe(true);
				expect(r.y + r.h <= v.h).toBe(true);
			}
		}
	});
	it("keeps the rail clear of the Scrap counter and the tension bar", () => {
		for (const v of VIEWPORTS) {
			for (const r of railRects(v, 6, 0)) for (const hud of topHud(v.w)) expect(overlaps(r, hud)).toBe(false);
		}
	});
	it("fits every panel clear of the rail and the top HUD, at every place", () => {
		for (const v of VIEWPORTS) {
			const rail = railRects(v, 6, 0);
			for (const size of panels(v)) {
				for (const place of ["center", "left", "right"] as const) {
					const fit = fitPanel(v, size, place);
					for (const hud of topHud(v.w)) expect(overlaps(fit.rect, hud)).toBe(false);
					for (const r of rail) expect(overlaps(fit.rect, r)).toBe(false);
					expect(fit.scale <= 1).toBe(true);
					expect(fit.scale >= MIN_PANEL_SCALE).toBe(true);
				}
			}
		}
	});
	it("draws panels at full size on a desktop screen when they fit", () => {
		expect(fitPanel({ w: 1920, h: 1020 }, { w: 360, h: 302 }, "left").scale).toBe(1);
	});
	it("puts a left panel right next to the rail", () => {
		const fit = fitPanel({ w: 1920, h: 1020 }, { w: 360, h: 302 }, "left");
		expect(fit.rect.x).toBe(RAIL.leftPx + RAIL.widthPx + RAIL.tabRoomPx + RAIL.marginPx);
		expect(fit.rect.x).toBe(panelArea({ w: 1920, h: 1020 }).x);
	});
	it("scrolls a long rail instead of running off a short screen", () => {
		// Nine menus with the hint on a small landscape phone: taller than the screen.
		const v = { w: 640, h: 324 };
		const s = railSizes(v.h);
		const content = 9 * s.buttonPx + 8 * s.gapPx + RAIL.hintPx + 2 * RAIL.padPx;
		const h = railViewHeight(v.h, content);
		expect(h < content).toBe(true);
		expect(h).toBe(v.h - 2 * RAIL.marginPx);
		// The rail is centred, so it keeps a margin at both ends.
		expect(v.h / 2 - h / 2 >= RAIL.marginPx).toBe(true);
	});
	it("draws a short rail at its own height", () => {
		expect(railViewHeight(1020, 200)).toBe(200);
	});
});
