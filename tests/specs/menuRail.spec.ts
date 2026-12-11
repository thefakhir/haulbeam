// The menu rail's rules (shared/ui/menuRail.ts): one panel open at a time, a second press closes,
// the close hint, and the layout: the rail below the chat window and the weather bar on desktop,
// folded into a MENU button clear of the thumbstick on phones, and every panel wholly on screen,
// clear of the Scrap counter and tension bar.
import {
	closeHint,
	closeMenu,
	fitPanel,
	HINT_OPENS,
	HudObstacles,
	MENU_TOGGLE,
	menuToggleRect,
	MIN_PANEL_SCALE,
	openMenu,
	overlaps,
	panelArea,
	pressMenu,
	RAIL,
	railCollapsed,
	railLayout,
	railRects,
	railSizes,
	railViewHeight,
	Rect,
	showHint,
	thumbZone,
} from "shared/ui/menuRail";
import { weatherBarLayout } from "shared/weather/bar";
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

function weather(w: number): Rect {
	const l = weatherBarLayout(w);
	return { x: l.x, y: l.y, w: l.width, h: l.height };
}

function inside(r: Rect, v: { w: number; h: number }): boolean {
	return r.x >= 0 && r.y >= 0 && r.x + r.w <= v.w + 1e-6 && r.y + r.h <= v.h + 1e-6;
}

/** The seven rail menus at launch: UPGRADES, MY DOCK, ODDS, ZONES, REGISTRY, SHOP, SETTINGS. */
const RAIL_MENUS = 7;

describe("layout", (it) => {
	it("keeps rail buttons at least 44 px high and inside the screen for six menus", () => {
		for (const v of VIEWPORTS) {
			const lay = railLayout(v, 6, {}, true);
			expect(inside(lay.view, v)).toBe(true);
			for (const r of railRects(v, 6, 2)) expect(r.h >= 44).toBe(true);
		}
	});
	it("keeps the rail clear of the Scrap counter and the tension bar", () => {
		for (const v of VIEWPORTS) {
			const lay = railLayout(v, RAIL_MENUS, { weather: weather(v.w) }, true);
			for (const hud of topHud(v.w)) {
				expect(overlaps(lay.view, hud)).toBe(false);
				if (lay.toggle) expect(overlaps(lay.toggle, hud)).toBe(false);
			}
		}
	});
	it("fits every panel clear of the rail and the top HUD, at every place", () => {
		for (const v of VIEWPORTS) {
			const rail = railRects(v, 6, 0);
			const collapsed = railCollapsed(v.h);
			for (const size of panels(v)) {
				for (const place of ["center", "left", "right"] as const) {
					const fit = fitPanel(v, size, place);
					for (const hud of topHud(v.w)) expect(overlaps(fit.rect, hud)).toBe(false);
					// On a phone the rail is folded into the MENU button while a panel is open.
					if (collapsed) expect(overlaps(fit.rect, menuToggleRect(v))).toBe(false);
					else for (const r of rail) expect(overlaps(fit.rect, r)).toBe(false);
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
	it("scrolls a long rail instead of running off a short desktop screen", () => {
		// Nine menus with the hint on a 520 px window: taller than the screen.
		const v = { w: 900, h: 520 };
		const s = railSizes(v.h);
		const content = 9 * s.buttonPx + 8 * s.gapPx + RAIL.hintPx + 2 * RAIL.padPx;
		const lay = railLayout(v, 9, {}, true);
		expect(lay.contentH).toBe(content);
		expect(lay.view.h < content).toBe(true);
		expect(lay.view.h).toBe(v.h - 2 * RAIL.marginPx);
		expect(railViewHeight(v.h, content)).toBe(v.h - 2 * RAIL.marginPx);
		// Centred, so it keeps a margin at both ends.
		expect(lay.view.y >= RAIL.marginPx).toBe(true);
	});
	it("draws a short rail at its own height", () => {
		expect(railViewHeight(1020, 200)).toBe(200);
	});
});

// The 812 x 719 Studio probe: the chat window's rect took every click on UPGRADES (y 138..186).
const PROBE_CHAT: Rect = { x: 8, y: 12, w: 324.8, h: 165.25 };
// iPhone 7 held sideways with the chat open: x 8..274, y 12..91.
const PHONE_CHAT: Rect = { x: 8, y: 12, w: 266.4, h: 79 };

describe("desktop rail and the chat window", (it) => {
	it("starts the rail below the chat window and the weather bar (812 x 719 probe)", () => {
		const v = { w: 812, h: 719 };
		const o: HudObstacles = { chat: PROBE_CHAT, weather: weather(v.w) };
		const lay = railLayout(v, RAIL_MENUS, o, true);
		expect(lay.collapsed).toBe(false);
		expect(lay.view.y >= PROBE_CHAT.y + PROBE_CHAT.h + RAIL.marginPx).toBe(true);
		const rects = railRects(v, RAIL_MENUS, 0, o);
		for (const r of rects) {
			expect(overlaps(r, PROBE_CHAT)).toBe(false);
			expect(overlaps(r, o.weather as Rect)).toBe(false);
		}
		// All seven buttons, UPGRADES with its hint, fit without scrolling.
		expect(lay.view.h).toBe(lay.contentH);
		expect(inside(lay.view, v)).toBe(true);
	});
	it("keeps the centred layout when the chat rect reads 0 x 0 or sits elsewhere", () => {
		const v = { w: 1280, h: 664 };
		const plain = railLayout(v, RAIL_MENUS, {}, false);
		expect(plain.view.y).toBe(v.h / 2 - plain.contentH / 2);
		expect(railLayout(v, RAIL_MENUS, { chat: { x: 8, y: 12, w: 0, h: 0 } }, false).view.y).toBe(plain.view.y);
		expect(railLayout(v, RAIL_MENUS, { chat: { x: 900, y: 12, w: 300, h: 400 } }, false).view.y).toBe(plain.view.y);
	});
	it("scrolls the rail under a tall chat window instead of running off the screen", () => {
		const v = { w: 1024, h: 560 };
		const chat: Rect = { x: 8, y: 12, w: 330, h: 220 };
		const lay = railLayout(v, RAIL_MENUS, { chat, weather: weather(v.w) }, true);
		expect(lay.view.y).toBe(chat.y + chat.h + RAIL.marginPx);
		expect(lay.view.h < lay.contentH).toBe(true);
		expect(lay.view.y + lay.view.h).toBe(v.h - RAIL.marginPx);
	});
	it("keeps panels out from under the chat window", () => {
		const v = { w: 812, h: 719 };
		const o: HudObstacles = { chat: PROBE_CHAT, weather: weather(v.w) };
		for (const size of [
			{ w: 720, h: 500 },
			{ w: 360, h: 302 },
			{ w: 560, h: 540 },
		]) {
			for (const place of ["center", "left", "right"] as const) {
				const fit = fitPanel(v, size, place, o, { minHeight: 200 });
				expect(overlaps(fit.rect, PROBE_CHAT)).toBe(false);
				expect(inside(fit.rect, v)).toBe(true);
			}
		}
	});
});

describe("phone rail: one MENU button", (it) => {
	const PHONES = [
		{ w: 667, h: 317 },
		{ w: 667, h: 339 },
		{ w: 666, h: 316 },
		{ w: 844, h: 332 },
		{ w: 740, h: 324 },
		{ w: 640, h: 324 },
	];
	it("folds the rail on every phone held sideways, and only there", () => {
		for (const v of PHONES) expect(railCollapsed(v.h)).toBe(true);
		for (const v of [
			{ w: 812, h: 719 },
			{ w: 1024, h: 700 },
			{ w: 1280, h: 664 },
		])
			expect(railCollapsed(v.h)).toBe(false);
	});
	it("puts MENU at the top left, at least 44 x 44, under the weather bar", () => {
		for (const v of PHONES) {
			const w = weather(v.w);
			const lay = railLayout(v, RAIL_MENUS, { weather: w });
			const t = lay.toggle as Rect;
			expect(t.w >= 44 && t.h >= 44).toBe(true);
			expect(t.x).toBe(RAIL.leftPx);
			expect(overlaps(t, w)).toBe(false);
			expect(t.y < v.h / 2).toBe(true);
			expect(MENU_TOGGLE.heightPx).toBe(t.h);
		}
	});
	it("leaves the lower-left thumbstick zone free with seven menus folded, chat open or not", () => {
		for (const v of PHONES) {
			for (const chat of [undefined, PHONE_CHAT]) {
				const lay = railLayout(v, RAIL_MENUS, { chat, weather: weather(v.w) });
				expect(overlaps(lay.toggle as Rect, thumbZone(v))).toBe(false);
				// With the chat open the button may tuck under its bottom edge, but its centre stays clear.
				const t = lay.toggle as Rect;
				if (chat) expect(t.y + t.h / 2 > chat.y + chat.h).toBe(true);
			}
		}
	});
	it("drops the seven buttons below MENU as a list that scrolls on screen, SETTINGS included", () => {
		for (const v of PHONES) {
			const lay = railLayout(v, RAIL_MENUS, { weather: weather(v.w) }, true);
			const t = lay.toggle as Rect;
			expect(lay.view.y >= t.y + t.h).toBe(true);
			expect(inside(lay.view, v)).toBe(true);
			// The view shows the list or scrolls; nothing is cut off out of reach.
			expect(lay.view.h <= lay.contentH).toBe(true);
			expect(lay.view.h > 2 * RAIL.compactButtonPx).toBe(true);
		}
	});
});

// The four panels that scroll, at their full unscaled sizes (MY DOCK with all six pads).
const SCROLL_PANELS = [
	{ name: "Shop", w: 720, h: 500, min: 210 },
	{ name: "Registry", w: 720, h: 480, min: 216 },
	{ name: "Exchange", w: 560, h: 540, min: 204 },
	{ name: "Dock", w: 420, h: 448, min: 176 },
];
const FIT_VIEWPORTS = [
	{ w: 667, h: 317 },
	{ w: 667, h: 339 },
	{ w: 666, h: 316 },
	{ w: 844, h: 332 },
	{ w: 740, h: 324 },
	{ w: 1024, h: 700 },
	{ w: 1280, h: 664 },
];

describe("panels on every screen", (it) => {
	it("keeps Shop, Registry, Exchange and My Dock wholly on screen at a scale of 0.6 or more", () => {
		for (const v of FIT_VIEWPORTS) {
			for (const chat of [undefined, railCollapsed(v.h) ? PHONE_CHAT : PROBE_CHAT]) {
				const o: HudObstacles = { chat, weather: weather(v.w) };
				for (const p of SCROLL_PANELS) {
					for (const place of ["center", "left", "right"] as const) {
						const fit = fitPanel(v, { w: p.w, h: p.h }, place, o, { minHeight: p.min });
						expect(inside(fit.rect, v)).toBe(true);
						expect(fit.rect.x + fit.rect.w <= v.w - RAIL.marginPx + 1e-6).toBe(true);
						expect(fit.rect.y + fit.rect.h <= v.h - RAIL.marginPx + 1e-6).toBe(true);
						expect(fit.scale >= MIN_PANEL_SCALE).toBe(true);
						expect(fit.scale <= 1).toBe(true);
						// Never taller than the panel itself; at least its header and a row, or the whole area.
						expect(fit.rect.h <= p.h * fit.scale + 1e-6).toBe(true);
						for (const hud of topHud(v.w)) expect(overlaps(fit.rect, hud)).toBe(false);
						if (chat) expect(overlaps(fit.rect, chat)).toBe(false);
						if (railCollapsed(v.h)) expect(overlaps(fit.rect, menuToggleRect(v, o))).toBe(false);
					}
				}
			}
		}
	});
	it("draws the scrolling panels large enough to read on a phone held sideways", () => {
		// The probe's 0.6 Shop (300 px tall in a 317 px HUD) ran off the screen; now it is cut short
		// at a larger scale and scrolls.
		const v = { w: 667, h: 317 };
		const shop = fitPanel(v, { w: 720, h: 500 }, "center", { weather: weather(v.w) }, { minHeight: 210 });
		expect(shop.scale > 0.8).toBe(true);
		expect(shop.rect.h < 500 * shop.scale).toBe(true);
		const dock = fitPanel(v, { w: 420, h: 448 }, "left", { weather: weather(v.w) }, { minHeight: 176 });
		expect(dock.scale).toBe(1);
	});
	it("shows a scrolling panel whole when the screen has room", () => {
		const fit = fitPanel({ w: 1920, h: 1020 }, { w: 720, h: 500 }, "center", {}, { minHeight: 210 });
		expect(fit.scale).toBe(1);
		expect(fit.rect.h).toBe(500);
	});
	it("keeps the fixed panels wholly on screen too", () => {
		for (const v of FIT_VIEWPORTS) {
			const o: HudObstacles = { weather: weather(v.w) };
			for (const size of panels(v)) {
				for (const place of ["center", "left", "right"] as const) {
					const fit = fitPanel(v, size, place, o);
					expect(inside(fit.rect, v)).toBe(true);
					expect(fit.scale >= MIN_PANEL_SCALE).toBe(true);
				}
			}
		}
	});
	it("shrinks a fixed panel below 0.6 rather than run it off a tiny screen", () => {
		const v = { w: 400, h: 200 };
		const fit = fitPanel(v, { w: 720, h: 500 }, "center");
		expect(fit.scale < MIN_PANEL_SCALE).toBe(true);
		expect(inside(fit.rect, v)).toBe(true);
	});
});
