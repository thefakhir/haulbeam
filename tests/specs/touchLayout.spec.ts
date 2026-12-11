// Touch layout (shared/ui/touchLayout.ts): BEAM fully on screen and clear of the jump button and
// the feed, the CAPACITOR prompt clear of BEAM, the guide clear of the prompt, the reveal card and
// the MENU corner on short screens; and the CHARGE hold always lets go.
import { CAPACITOR } from "shared/content/generated";
import { REVEAL_CARD, revealCardScale } from "shared/fleet/rebootLook";
import {
	BEAM,
	CAPACITOR_PANEL,
	ChargeHold,
	FEED,
	HOLD_GRACE_SECONDS,
	MENU_CORNER,
	Rect,
	Screen,
	beamRect,
	capacitorRect,
	feedLineCap,
	feedMaxHeight,
	feedRect,
	guideMode,
	guideRect,
	inside,
	isShort,
	jumpRect,
	overlaps,
} from "shared/ui/touchLayout";
import { describe, expect } from "./harness";

/** Roblox's top bar takes this much of the screen above the HUD. */
const TOP_BAR = 58;

function screen(w: number, h: number, touch = true): Screen {
	return { w, h: h - TOP_BAR, viewportMinPx: math.min(w, h), touch };
}

const IPHONE_7 = screen(667, 375);
const PHONES: ReadonlyArray<[string, Screen]> = [
	["iPhone 7 landscape", IPHONE_7],
	["Android 800x360", screen(800, 360)],
	["iPhone 14 landscape", screen(844, 390)],
	["Android 915x412", screen(915, 412)],
];
const TABLETS: ReadonlyArray<[string, Screen]> = [
	["iPad landscape", screen(1024, 768)],
	["iPad Pro landscape", screen(1366, 1024)],
	["touch laptop 1280x720", screen(1280, 720)],
	["touch screen 960x540", screen(960, 540)],
];
const TOUCH = [...PHONES, ...TABLETS];
const DESKTOPS: ReadonlyArray<[string, Screen]> = [
	["desktop 1920x1080", screen(1920, 1080, false)],
	["desktop 1280x720", screen(1280, 720, false)],
	["short window 1280x480", screen(1280, 480, false)],
];

/** The reveal card (client/ui/RevealCard) once it has slid up: bottom at 82% of the HUD. */
function revealRect(s: Screen): Rect {
	const scale = revealCardScale(s.w);
	const w = REVEAL_CARD.width * scale;
	const h = REVEAL_CARD.height * scale;
	return { x: (s.w - w) / 2, y: s.h * 0.82 - h, w, h };
}

function show(r: Rect | undefined): string {
	return r === undefined ? "none" : `${r.x},${r.y} ${r.w}x${r.h}`;
}

describe("BEAM button", (it) => {
	it("is fully on screen, at least 88 px and clear of the jump button on every touch screen", () => {
		for (const [name, s] of TOUCH) {
			const beam = beamRect(s);
			if (!inside(beam, s.w, s.h)) error(`${name}: BEAM ${show(beam)} leaves the ${s.w}x${s.h} HUD`);
			if (beam.w < BEAM.minPx || beam.h < BEAM.minPx) error(`${name}: BEAM is ${beam.w} px`);
			if (overlaps(beam, jumpRect(s))) error(`${name}: BEAM ${show(beam)} covers jump ${show(jumpRect(s))}`);
		}
	});
	it("sits beside the jump button on the iPhone 7, not above the top of the screen", () => {
		const beam = beamRect(IPHONE_7);
		const jump = jumpRect(IPHONE_7);
		expect(isShort(IPHONE_7)).toBe(true);
		expect(beam.y >= 0).toBe(true);
		expect(beam.x + beam.w <= jump.x).toBe(true);
		expect(beam.y + beam.h).toBe(jump.y + jump.h);
	});
	it("sits above the jump button on a tablet", () => {
		const s = screen(1024, 768);
		const beam = beamRect(s);
		const jump = jumpRect(s);
		expect(beam.y + beam.h <= jump.y).toBe(true);
		expect(beam.w).toBe(BEAM.largePx);
	});
});

describe("rare feed on touch", (it) => {
	it("never reaches BEAM with as many lines as fit", () => {
		for (const [name, s] of TOUCH) {
			const max = feedMaxHeight(s);
			const lines = feedLineCap(max, 5);
			const feed = feedRect(s, lines);
			if (lines > 0 && overlaps(feed, beamRect(s))) error(`${name}: feed ${show(feed)} covers BEAM ${show(beamRect(s))}`);
		}
	});
	it("keeps at least one line on the phones", () => {
		for (const [name, s] of PHONES) {
			if (feedLineCap(feedMaxHeight(s), 5) < 1) error(`${name}: no feed line fits`);
		}
	});
	it("has no limit without touch, and the cap never exceeds the lines there are", () => {
		expect(feedMaxHeight(screen(1920, 1080, false))).toBe(undefined);
		expect(feedLineCap(undefined, 3)).toBe(3);
		expect(feedLineCap(1000, 2)).toBe(2);
		expect(feedLineCap(FEED.padPx * 2 + FEED.linePx - 1, 4)).toBe(0);
		expect(feedLineCap(FEED.padPx * 2 + FEED.linePx, 4)).toBe(1);
	});
});

describe("CAPACITOR prompt", (it) => {
	it("is on screen and clear of BEAM and the jump button on every touch screen", () => {
		for (const [name, s] of TOUCH) {
			const cap = capacitorRect(s);
			if (!inside(cap, s.w, s.h)) error(`${name}: prompt ${show(cap)} leaves the HUD`);
			if (overlaps(cap, beamRect(s))) error(`${name}: prompt ${show(cap)} covers BEAM ${show(beamRect(s))}`);
			if (overlaps(cap, jumpRect(s))) error(`${name}: prompt ${show(cap)} covers jump`);
		}
	});
	it("stays bottom centre on desktop and tall screens as before", () => {
		const s = screen(1920, 1080, false);
		const cap = capacitorRect(s);
		expect(cap.x).toBe((s.w - CAPACITOR_PANEL.widthPx) / 2);
		expect(cap.y + cap.h).toBe(s.h - CAPACITOR_PANEL.bottomPx);
	});
	it("gives CHARGE a thumb-sized height", () => {
		expect(CAPACITOR_PANEL.chargeHeightPx >= 48).toBe(true);
	});
});

describe("first-time guide", (it) => {
	it("never covers the CAPACITOR prompt while it is up, on any screen", () => {
		for (const [name, s] of [...TOUCH, ...DESKTOPS]) {
			const guide = guideRect(s, guideMode(s, true, false));
			if (guide !== undefined && overlaps(guide, capacitorRect(s))) {
				error(`${name}: guide ${show(guide)} covers the prompt ${show(capacitorRect(s))}`);
			}
		}
	});
	it("never covers the reveal card while it is up, on any screen", () => {
		for (const [name, s] of [...TOUCH, ...DESKTOPS]) {
			const guide = guideRect(s, guideMode(s, false, true));
			if (guide !== undefined && overlaps(guide, revealRect(s))) {
				error(`${name}: guide ${show(guide)} covers the reveal card ${show(revealRect(s))}`);
			}
		}
	});
	it("on short screens stays clear of the MENU corner, BEAM and the tension bar", () => {
		for (const [name, s] of [...TOUCH, ...DESKTOPS]) {
			if (!isShort(s)) continue;
			for (const mode of ["full", "titleOnly"] as const) {
				const guide = guideRect(s, mode)!;
				if (overlaps(guide, MENU_CORNER)) error(`${name}: guide ${show(guide)} reaches the MENU corner`);
				if (s.touch && overlaps(guide, beamRect(s))) error(`${name}: guide ${show(guide)} covers BEAM`);
				if (guide.y < 110) error(`${name}: guide starts above the tension bar's bottom`);
			}
		}
	});
	it("shows in full on tall screens and steps aside only on short ones", () => {
		const tall = screen(1920, 1080, false);
		expect(guideMode(tall, true, true)).toBe("full");
		expect(guideMode(IPHONE_7, false, false)).toBe("full");
		expect(guideMode(IPHONE_7, true, false)).toBe("titleOnly");
		expect(guideMode(IPHONE_7, true, true)).toBe("hidden");
		expect(guideRect(IPHONE_7, "hidden")).toBe(undefined);
	});
});

const BAR = CAPACITOR.targetHoldSeconds + 2 * CAPACITOR.goodWindowSeconds;

describe("CHARGE hold", (it) => {
	it("ends on the same touch that started it, wherever the finger is", () => {
		const hold = new ChargeHold<string>(BAR);
		expect(hold.press("touch1", true, 0)).toBe(true);
		expect(hold.end("touch2")).toBe(false);
		expect(hold.end("key")).toBe(false);
		expect(hold.isHeld()).toBe(true);
		expect(hold.end("touch1")).toBe(true);
		expect(hold.isHeld()).toBe(false);
	});
	it("takes the next press after a release (never stuck)", () => {
		const hold = new ChargeHold<string>(BAR);
		hold.press("touch1", true, 0);
		hold.end("touch1");
		expect(hold.press("touch3", true, 5)).toBe(true);
		expect(hold.heldFor(6)).toBe(1);
	});
	it("ignores a second press while one is going, and any press out of range", () => {
		const hold = new ChargeHold<string>(BAR);
		expect(hold.press("a", false, 0)).toBe(false);
		expect(hold.press("a", true, 0)).toBe(true);
		expect(hold.press("b", true, 0.1)).toBe(false);
		expect(hold.end("b")).toBe(false);
	});
	it("lets go by itself one second after the bar is full", () => {
		const hold = new ChargeHold<string>(BAR);
		hold.press("a", true, 10);
		expect(hold.expire(10 + BAR)).toBe(false);
		expect(hold.expire(10 + BAR + HOLD_GRACE_SECONDS)).toBe(true);
		expect(hold.isHeld()).toBe(false);
		expect(hold.expire(10 + BAR + 5)).toBe(false);
		expect(hold.press("b", true, 20)).toBe(true);
	});
	it("cancel ends a hold once (walking away, lost focus)", () => {
		const hold = new ChargeHold<string>(BAR);
		expect(hold.cancel()).toBe(false);
		hold.press("a", true, 0);
		expect(hold.cancel()).toBe(true);
		expect(hold.cancel()).toBe(false);
		expect(hold.heldFor(3)).toBe(0);
	});
});
