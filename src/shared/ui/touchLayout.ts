// Where the touch controls and the HUD pieces near them sit, and the CHARGE hold rules. Kept
// pure (no Roblox services) so a Lune spec checks the rectangles on phone, tablet and desktop
// screens. The client side (client/ui/BeamButton, RareFeed, CapacitorPrompt, TutorialGuide)
// calls these with the HUD's size.
//
// Pixels are in the HUD's ScreenGui space: below the Roblox top bar (IgnoreGuiInset off). Every
// bottom-anchored piece (BEAM, the jump button, the CAPACITOR prompt) keeps the same bottom
// distance in screen space, since the top bar only takes room at the top.

export interface Rect {
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
}

export function overlaps(a: Rect, b: Rect): boolean {
	return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** True when `r` lies fully inside a w x h area. */
export function inside(r: Rect, w: number, h: number): boolean {
	return r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h;
}

/** Roblox's touch jump button: 70 px when the screen's short side is at most 500 px, else 120 px. */
export const JUMP = { smallPx: 70, largePx: 120, smallScreenMaxPx: 500 } as const;

/** A HUD at or below this height uses the short layout (BEAM beside the jump button, compact guide). */
export const SHORT_HUD_PX = 540;

/** The BEAM button: never smaller than this, and this far from the jump button. */
export const BEAM = { minPx: 88, smallPx: 96, largePx: 120, gapPx: 12 } as const;

/** The rare-catch feed (client/ui/RareFeed): top right. */
export const FEED = { topPx: 76, rightPx: 16, widthPx: 320, linePx: 22, lineGapPx: 2, padPx: 8, gapPx: 12 } as const;

/** The CAPACITOR prompt (client/ui/CapacitorPrompt). CHARGE is at least 48 px tall for a thumb. */
export const CAPACITOR_PANEL = {
	widthPx: 340,
	shortWidthPx: 300,
	heightPx: 114,
	chargeHeightPx: 48,
	/** Bottom distance on tall screens (above the jump button's row) and on short ones. */
	bottomPx: 150,
	shortBottomPx: 20,
	edgePx: 8,
} as const;

/** The first-time guide (client/ui/TutorialGuide). */
export const GUIDE = {
	maxWidthPx: 620,
	/** Tall screens: below the tension bar (80 px, 30 tall). */
	topPx: 120,
	heightPx: 100,
	/** Short screens: a compact strip right under the tension bar, kept off the left edge. */
	shortTopPx: 114,
	shortHeightPx: 68,
	/** The strip with its hint line hidden (title only). */
	titleOnlyHeightPx: 32,
	shortSidePx: 72,
	shortPadPx: 6,
} as const;

/** Where the collapsed MENU button sits at the top left; the short guide stays clear of it. */
export const MENU_CORNER: Rect = { x: 8, y: 8, w: 52, h: 112 };

export interface Screen {
	/** The HUD's size (ScreenGui AbsoluteSize). */
	readonly w: number;
	readonly h: number;
	/** The camera viewport's short side: Roblox picks the jump button's size from it. */
	readonly viewportMinPx: number;
	readonly touch: boolean;
}

export function isShort(s: Screen): boolean {
	return s.h <= SHORT_HUD_PX;
}

/** Roblox's jump button (PlayerModule TouchJump): bottom right, sized by the viewport. */
export function jumpRect(s: Screen): Rect {
	const small = s.viewportMinPx <= JUMP.smallScreenMaxPx;
	const size = small ? JUMP.smallPx : JUMP.largePx;
	const x = s.w - (size * 1.5 - 10);
	const y = small ? s.h - size - 20 : s.h - size * 1.75;
	return { x, y, w: size, h: size };
}

/**
 * The BEAM button. On short screens it sits left of the jump button, bottoms aligned, so it is
 * always fully on screen; on tall screens above the jump button, right edges aligned.
 */
export function beamRect(s: Screen): Rect {
	const jump = jumpRect(s);
	const size = math.max(BEAM.minPx, s.viewportMinPx <= JUMP.smallScreenMaxPx ? BEAM.smallPx : BEAM.largePx);
	if (isShort(s)) {
		return { x: jump.x - BEAM.gapPx - size, y: jump.y + jump.h - size, w: size, h: size };
	}
	return { x: jump.x + jump.w - size, y: jump.y - BEAM.gapPx - size, w: size, h: size };
}

/** The feed's tallest panel on this screen: on touch it stops above BEAM; undefined means no limit. */
export function feedMaxHeight(s: Screen): number | undefined {
	if (!s.touch) return undefined;
	return math.max(0, beamRect(s).y - FEED.gapPx - FEED.topPx);
}

/** How many feed lines fit in `maxHeight` (one row each, no wrapping); all when there is no limit. */
export function feedLineCap(maxHeight: number | undefined, lines: number): number {
	if (maxHeight === undefined) return lines;
	const fit = math.floor((maxHeight - 2 * FEED.padPx + FEED.lineGapPx) / (FEED.linePx + FEED.lineGapPx));
	return math.clamp(fit, 0, lines);
}

/** The feed panel's rectangle with `lines` one-row lines (for the spec and the touch layout). */
export function feedRect(s: Screen, lines: number): Rect {
	const h = lines > 0 ? 2 * FEED.padPx + lines * FEED.linePx + (lines - 1) * FEED.lineGapPx : 0;
	return { x: s.w - FEED.rightPx - FEED.widthPx, y: FEED.topPx, w: FEED.widthPx, h };
}

/**
 * The CAPACITOR prompt. Tall screens: bottom centre, above the jump button's row. Short screens:
 * at the bottom; on touch, left of BEAM so the two never overlap.
 */
export function capacitorRect(s: Screen): Rect {
	const c = CAPACITOR_PANEL;
	if (!isShort(s)) {
		return { x: (s.w - c.widthPx) / 2, y: s.h - c.bottomPx - c.heightPx, w: c.widthPx, h: c.heightPx };
	}
	const w = c.shortWidthPx;
	const y = s.h - c.shortBottomPx - c.heightPx;
	if (!s.touch) return { x: (s.w - w) / 2, y, w, h: c.heightPx };
	const right = beamRect(s).x - BEAM.gapPx;
	const x = math.max(c.edgePx, math.min((s.w - w) / 2, right - w));
	return { x, y, w, h: c.heightPx };
}

export type GuideMode = "full" | "titleOnly" | "hidden";

/**
 * How the guide shows. On short screens it hides while the reveal card is up (the card fills the
 * middle of the screen and already names the catch) and drops its hint line while the CAPACITOR
 * prompt is up, so it never covers either. Tall screens have room for all three.
 */
export function guideMode(s: Screen, capacitorUp: boolean, revealUp: boolean): GuideMode {
	if (!isShort(s)) return "full";
	if (revealUp) return "hidden";
	return capacitorUp ? "titleOnly" : "full";
}

/** The guide panel's rectangle in a mode (undefined when hidden). */
export function guideRect(s: Screen, mode: GuideMode): Rect | undefined {
	if (mode === "hidden") return undefined;
	if (!isShort(s)) {
		const w = math.min(s.w * 0.9, GUIDE.maxWidthPx);
		return { x: (s.w - w) / 2, y: GUIDE.topPx, w, h: GUIDE.heightPx };
	}
	const w = math.min(s.w - 2 * GUIDE.shortSidePx, GUIDE.maxWidthPx);
	const h = mode === "titleOnly" ? GUIDE.titleOnlyHeightPx : GUIDE.shortHeightPx;
	return { x: (s.w - w) / 2, y: GUIDE.shortTopPx, w, h };
}

// The CHARGE hold. One source holds at a time: the F key, the mouse, or one touch (by its
// InputObject). It ends when that same source lets go (wherever the finger is by then), when the
// player walks out of range, or after the bar's length plus a second, so a release the client
// never saw cannot leave CHARGE stuck.

/** Seconds past the end of the bar after which a hold lets go by itself. */
export const HOLD_GRACE_SECONDS = 1;

export class ChargeHold<T> {
	private source: T | undefined;
	private since = 0;

	constructor(private readonly barSeconds: number) {}

	isHeld(): boolean {
		return this.source !== undefined;
	}

	/** Seconds held, 0 when not held. */
	heldFor(now: number): number {
		return this.source !== undefined ? now - this.since : 0;
	}

	/** Starts a hold from `source`; false when one is already going or the player is not near. */
	press(source: T, near: boolean, now: number): boolean {
		if (!near || this.source !== undefined) return false;
		this.source = source;
		this.since = now;
		return true;
	}

	/** An input ended: true when it is the one holding (the hold ends). */
	end(source: T): boolean {
		if (this.source === undefined || this.source !== source) return false;
		this.source = undefined;
		return true;
	}

	/** Ends any hold (out of range, window lost focus): true when one was going. */
	cancel(): boolean {
		if (this.source === undefined) return false;
		this.source = undefined;
		return true;
	}

	/** Each frame: true when the hold has gone past the cap and ends now. */
	expire(now: number): boolean {
		if (this.source === undefined || now - this.since < this.barSeconds + HOLD_GRACE_SECONDS) return false;
		this.source = undefined;
		return true;
	}
}
