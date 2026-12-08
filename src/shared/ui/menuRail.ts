// The menu rail's rules, kept pure (no Roblox services) so a Lune spec checks them. The client
// side, client/ui/MenuRail.ts, draws the buttons and panels and calls these.
//
// Rules: at most one menu panel is open. Pressing a menu's button opens it and closes the one that
// was open; pressing the open menu's button closes it. The X, Escape and the gamepad B button
// close the open panel. The open menu's button shows a hint, "Click again to close", the first few
// times it opens in a session and whenever the pointer rests on it.

/** What a press, an open or a close changes: the panel to hide and the panel to show. */
export interface MenuChange {
	readonly open: string | undefined;
	readonly hide: string | undefined;
	readonly show: string | undefined;
}

function change(before: string | undefined, after: string | undefined): MenuChange {
	if (before === after) return { open: after, hide: undefined, show: undefined };
	return { open: after, hide: before, show: after };
}

/** The menu's button was pressed: opens it, or closes it when it is the open one. */
export function pressMenu(open: string | undefined, id: string): MenuChange {
	return change(open, open === id ? undefined : id);
}

/** Opens a menu (from code, e.g. a prompt in the world); the open one closes first. */
export function openMenu(open: string | undefined, id: string): MenuChange {
	return change(open, id);
}

/**
 * Closes the open panel. With an id, closes only if that menu is the open one, so a panel that
 * closes itself late (walked away, timed out) never closes another menu.
 */
export function closeMenu(open: string | undefined, id?: string): MenuChange {
	if (id !== undefined && open !== id) return change(open, open);
	return change(open, undefined);
}

export type MenuInputKind = "keyboard" | "touch" | "gamepad";

/** The hint on the open menu's button. */
export function closeHint(kind: MenuInputKind): string {
	if (kind === "touch") return "Tap again to close";
	if (kind === "gamepad") return "Press B to close";
	return "Click again to close";
}

/** How many times each menu shows the hint by itself in a session; after that only on hover. */
export const HINT_OPENS = 3;

/** Whether the open menu's button shows the hint; `opens` counts this session's opens, this one included. */
export function showHint(opens: number, hovering: boolean): boolean {
	return hovering || opens <= HINT_OPENS;
}

// Layout. Pixels in the HUD's ScreenGui space (below the Roblox top bar).

export interface Rect {
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
}

export function overlaps(a: Rect, b: Rect): boolean {
	return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** The rail: a column of buttons at the left edge, centred vertically. */
export const RAIL = {
	leftPx: 8,
	widthPx: 156,
	/** Button height on screens at least `tallPx` high, and below that (both at or above 44 px for touch). */
	buttonPx: 48,
	compactButtonPx: 44,
	gapPx: 8,
	compactGapPx: 4,
	tallPx: 500,
	/** The extra height of a button while it shows the hint line. */
	hintPx: 18,
	/** The X close button: 44 px for touch. */
	closePx: 44,
	/** Room kept between panels and the rail or the screen edge. */
	marginPx: 12,
	/** Padding inside the rail's scrolling frame (room for the open button's stroke). */
	padPx: 3,
	/** Room right of the buttons for the open tab and the scroll bar. */
	tabRoomPx: 14,
};

/** The rail's drawn height: its content, but never taller than the screen less a margin at each end (it scrolls then). */
export function railViewHeight(viewportHeight: number, contentHeight: number): number {
	return math.max(0, math.min(contentHeight, viewportHeight - 2 * RAIL.marginPx));
}

/**
 * The top of the HUD that panels keep clear: the Scrap counter (y 8 to 72) and the tension bar
 * (y 80 to 110), both centred, plus a gap.
 */
export const TOP_RESERVE_PX = 118;
/** Panels never shrink below this, so text stays readable; on very small screens they may then reach the screen edge. */
export const MIN_PANEL_SCALE = 0.6;

export interface RailSizes {
	readonly buttonPx: number;
	readonly gapPx: number;
}

export function railSizes(viewportHeight: number): RailSizes {
	return viewportHeight >= RAIL.tallPx
		? { buttonPx: RAIL.buttonPx, gapPx: RAIL.gapPx }
		: { buttonPx: RAIL.compactButtonPx, gapPx: RAIL.compactGapPx };
}

/** The rail buttons' rectangles, top to bottom; `hintIndex` is the button showing the hint line. */
export function railRects(viewport: { w: number; h: number }, count: number, hintIndex?: number): Rect[] {
	const s = railSizes(viewport.h);
	const heights = new Array<number>();
	let total = 0;
	for (let i = 0; i < count; i++) {
		const h = s.buttonPx + (i === hintIndex ? RAIL.hintPx : 0);
		heights.push(h);
		total += h + (i > 0 ? s.gapPx : 0);
	}
	let y = viewport.h / 2 - total / 2;
	const rects = new Array<Rect>();
	for (const h of heights) {
		rects.push({ x: RAIL.leftPx, y, w: RAIL.widthPx, h });
		y += h + s.gapPx;
	}
	return rects;
}

/** Where a panel sits: centred in the free area, next to the rail, or at the right edge. */
export type PanelPlace = "center" | "left" | "right";

/** The free area for panels: right of the rail, under the top reserve, inside the margins. */
export function panelArea(viewport: { w: number; h: number }): Rect {
	const x = RAIL.leftPx + RAIL.widthPx + RAIL.tabRoomPx + RAIL.marginPx;
	const y = TOP_RESERVE_PX;
	return { x, y, w: math.max(0, viewport.w - RAIL.marginPx - x), h: math.max(0, viewport.h - RAIL.marginPx - y) };
}

export interface PanelFit {
	/** The scale to draw the panel at (1 or less). */
	readonly scale: number;
	/** The panel's rectangle at that scale. */
	readonly rect: Rect;
}

/** Fits a panel of the given unscaled size into the free area. */
export function fitPanel(viewport: { w: number; h: number }, size: { w: number; h: number }, place: PanelPlace): PanelFit {
	const area = panelArea(viewport);
	const scale = math.max(MIN_PANEL_SCALE, math.min(1, area.w / math.max(1, size.w), area.h / math.max(1, size.h)));
	const w = size.w * scale;
	const h = size.h * scale;
	const y = area.y + math.max(0, (area.h - h) / 2);
	let x: number;
	if (place === "left") x = area.x;
	else if (place === "right") x = area.x + math.max(0, area.w - w);
	else x = area.x + math.max(0, (area.w - w) / 2);
	return { scale, rect: { x, y, w, h } };
}
