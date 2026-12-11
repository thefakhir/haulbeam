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


/** A rect with an area: a chat window that reads 0 x 0 (not laid out yet, or turned off) is none. */
function solid(r: Rect | undefined): r is Rect {
	return r !== undefined && r.w > 0 && r.h > 0;
}

/**
 * Two layouts, by screen height:
 * - Tall screens (desktop, `tallPx` and up): a column of buttons at the left edge, centred, but
 *   always below the chat window and the weather bar, which sit top left. Roblox's chat window
 *   takes every click inside its rect, so a button under it cannot be pressed.
 * - Short screens (every phone held sideways): one MENU button top left, under the weather bar.
 *   Tapping it drops the labelled column below it as a scrolling list; opening a menu folds it
 *   again. The lower left stays free for the movement thumbstick.
 */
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

/** The MENU button that stands for the folded rail on short screens. */
export const MENU_TOGGLE = { label: "MENU", widthPx: 120, heightPx: 48 };

/**
 * Where the movement thumbstick lives on a touch screen: the left 40% of the width, the lower 60%
 * of the height. Nothing of the rail stays there while it is folded.
 */
export const THUMB_ZONE = { widthFrac: 0.4, heightFrac: 0.6 };

export function thumbZone(viewport: { w: number; h: number }): Rect {
	const h = viewport.h * THUMB_ZONE.heightFrac;
	return { x: 0, y: viewport.h - h, w: viewport.w * THUMB_ZONE.widthFrac, h };
}

/** Whether the rail folds into the MENU button on this screen. */
export function railCollapsed(viewportHeight: number): boolean {
	return viewportHeight < RAIL.tallPx;
}

/**
 * HUD at the top left that the rail and the panels keep clear of, in the HUD's ScreenGui space:
 * the chat window (TextChatService.ChatWindowConfiguration's absolute rect) and the weather bar.
 */
export interface HudObstacles {
	readonly chat?: Rect;
	readonly weather?: Rect;
}

function obstacleList(o: HudObstacles | undefined): Rect[] {
	const out = new Array<Rect>();
	if (o === undefined) return out;
	if (solid(o.chat)) out.push(o.chat);
	if (solid(o.weather)) out.push(o.weather);
	return out;
}

/** The lowest bottom edge among the rects that reach into the band x in [left, right); 0 if none. */
function bottomIn(rects: ReadonlyArray<Rect>, left: number, right: number): number {
	let bottom = 0;
	for (const r of rects) if (r.x < right && r.x + r.w > left) bottom = math.max(bottom, r.y + r.h);
	return bottom;
}

/** The rail's drawn height: its content, but never taller than the screen less a margin at each end (it scrolls then). */
export function railViewHeight(viewportHeight: number, contentHeight: number): number {
	return math.max(0, math.min(contentHeight, viewportHeight - 2 * RAIL.marginPx));
}

/**
 * The top of the HUD that panels keep clear: the Scrap counter (y 8 to 72) and the tension bar
 * (y 80 to 110), both centred, plus a gap.
 */
export const TOP_RESERVE_PX = 118;
/**
 * The smaller reserve a fixed-size panel may use when it cannot fit under the full one at
 * MIN_PANEL_SCALE: under the Scrap counter only. The tension bar shows only during a tow, and a
 * menu opened mid-tow covers it until it closes.
 */
export const SHORT_TOP_RESERVE_PX = 80;
/** Panels never shrink below this while they can fit at it; a scrolling panel never does. */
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

/** The column's content height: the buttons, the gaps, the hint line and the padding. */
export function railContentHeight(viewportHeight: number, count: number, withHint: boolean): number {
	const s = railSizes(viewportHeight);
	if (count <= 0) return 2 * RAIL.padPx;
	return count * s.buttonPx + (count - 1) * s.gapPx + (withHint ? RAIL.hintPx : 0) + 2 * RAIL.padPx;
}

/** The MENU button's rect on a short screen: under the weather bar and the chat, above the thumbstick zone. */
export function menuToggleRect(viewport: { w: number; h: number }, obstacles?: HudObstacles): Rect {
	const w = MENU_TOGGLE.widthPx;
	const h = MENU_TOGGLE.heightPx;
	const below = bottomIn(obstacleList(obstacles), RAIL.leftPx, RAIL.leftPx + w);
	const want = below > 0 ? below + RAIL.gapPx : RAIL.marginPx;
	// The thumbstick zone wins over the chat window: a button may sit partly under the chat, with
	// its centre clear, but never in the thumbstick's way.
	const y = math.max(RAIL.padPx, math.min(want, thumbZone(viewport).y - h));
	return { x: RAIL.leftPx, y, w, h };
}

export interface RailLayout {
	/** True on short screens: the column is folded into the MENU button. */
	readonly collapsed: boolean;
	/** The MENU button (short screens only). */
	readonly toggle: Rect | undefined;
	/** The rail's scrolling frame: on short screens, the dropped list (drawn only while open). */
	readonly view: Rect;
	/** The content height inside the frame (it scrolls when taller than view.h). */
	readonly contentH: number;
}

/**
 * Lays out the rail for `count` buttons; `withHint` when the open button shows its hint line.
 * The frame's x and width include the padding and the room for the open tab.
 */
export function railLayout(
	viewport: { w: number; h: number },
	count: number,
	obstacles?: HudObstacles,
	withHint = false,
): RailLayout {
	const contentH = railContentHeight(viewport.h, count, withHint);
	const x = RAIL.leftPx - RAIL.padPx;
	const w = RAIL.widthPx + RAIL.padPx + RAIL.tabRoomPx;
	if (railCollapsed(viewport.h)) {
		const toggle = menuToggleRect(viewport, obstacles);
		const y = toggle.y + toggle.h + RAIL.compactGapPx;
		const h = math.max(0, math.min(contentH, viewport.h - RAIL.marginPx - y));
		return { collapsed: true, toggle, view: { x, y, w, h }, contentH };
	}
	const fitH = railViewHeight(viewport.h, contentH);
	const centred = viewport.h / 2 - fitH / 2;
	const below = bottomIn(obstacleList(obstacles), x, x + w);
	const y = below > 0 ? math.max(centred, below + RAIL.marginPx) : centred;
	const h = math.max(0, math.min(contentH, viewport.h - RAIL.marginPx - y));
	return { collapsed: false, toggle: undefined, view: { x, y, w, h }, contentH };
}

/**
 * The rail buttons' rectangles, top to bottom, unscrolled (on a short screen, the dropped list);
 * `hintIndex` is the button showing the hint line.
 */
export function railRects(
	viewport: { w: number; h: number },
	count: number,
	hintIndex?: number,
	obstacles?: HudObstacles,
): Rect[] {
	const s = railSizes(viewport.h);
	const lay = railLayout(viewport, count, obstacles, hintIndex !== undefined);
	const rects = new Array<Rect>();
	let y = lay.view.y + RAIL.padPx;
	for (let i = 0; i < count; i++) {
		const h = s.buttonPx + (i === hintIndex ? RAIL.hintPx : 0);
		rects.push({ x: RAIL.leftPx, y, w: RAIL.widthPx, h });
		y += h + s.gapPx;
	}
	return rects;
}

/** Where a panel sits: centred in the free area, next to the rail, or at the right edge. */
export type PanelPlace = "center" | "left" | "right";

/**
 * The free areas for panels, best first: right of the rail (on a short screen, of the screen
 * edge) and under the top reserve, pushed down below any top-left HUD it reaches into (the chat
 * window, the weather bar, the MENU button); and for each such HUD rect, the area right of it.
 */
export function panelAreas(viewport: { w: number; h: number }, obstacles?: HudObstacles, reserve = TOP_RESERVE_PX): Rect[] {
	const rects = obstacleList(obstacles);
	if (railCollapsed(viewport.h)) rects.push(menuToggleRect(viewport, obstacles));
	const base = railCollapsed(viewport.h) ? RAIL.marginPx : RAIL.leftPx + RAIL.widthPx + RAIL.tabRoomPx + RAIL.marginPx;
	const lefts = [base];
	for (const r of rects) {
		const right = r.x + r.w + RAIL.marginPx;
		if (right > base && !lefts.includes(right)) lefts.push(right);
	}
	const areas = new Array<Rect>();
	for (const x of lefts) {
		const below = bottomIn(rects, x, viewport.w);
		const y = math.max(reserve, below > 0 ? below + RAIL.gapPx : 0);
		areas.push({ x, y, w: math.max(0, viewport.w - RAIL.marginPx - x), h: math.max(0, viewport.h - RAIL.marginPx - y) });
	}
	return areas;
}

/** The first free area (the one panels use when it fits them). */
export function panelArea(viewport: { w: number; h: number }, obstacles?: HudObstacles): Rect {
	return panelAreas(viewport, obstacles)[0];
}

export interface PanelFit {
	/** The scale to draw the panel at (1 or less). */
	readonly scale: number;
	/** The panel's rectangle at that scale, on screen. Its unscaled height is rect.h / scale. */
	readonly rect: Rect;
}

/** A panel whose body scrolls: it may be drawn shorter than its full height, down to `minHeight` (unscaled). */
export interface ScrollFit {
	readonly minHeight: number;
}

function placeIn(area: Rect, w: number, h: number, scale: number, place: PanelPlace): PanelFit {
	const y = area.y + math.max(0, (area.h - h) / 2);
	let x: number;
	if (place === "left") x = area.x;
	else if (place === "right") x = area.x + math.max(0, area.w - w);
	else x = area.x + math.max(0, (area.w - w) / 2);
	return { scale, rect: { x, y, w, h } };
}

/** A scrolling panel: as large as the width and `minHeight` allow (not under MIN_PANEL_SCALE), cut to the area's height. */
function scrollFitIn(area: Rect, size: { w: number; h: number }, minHeight: number, place: PanelPlace): PanelFit {
	const sw = area.w / math.max(1, size.w);
	const sh = area.h / math.max(1, math.min(minHeight, size.h));
	let scale = math.clamp(math.min(1, sw, sh), MIN_PANEL_SCALE, 1);
	// Only a screen narrower than the panel at MIN_PANEL_SCALE gets less: the rect stays on screen.
	if (size.w * scale > area.w) scale = sw;
	return placeIn(area, size.w * scale, math.min(size.h * scale, area.h), scale, place);
}

/** A fixed-size panel: scaled to fit the area whole. */
function wholeFitIn(area: Rect, size: { w: number; h: number }, place: PanelPlace): PanelFit {
	const scale = math.min(1, area.w / math.max(1, size.w), area.h / math.max(1, size.h));
	return placeIn(area, size.w * scale, size.h * scale, scale, place);
}

function better(a: PanelFit | undefined, b: PanelFit): boolean {
	if (a === undefined) return true;
	if (b.scale !== a.scale) return b.scale > a.scale;
	return b.rect.h > a.rect.h;
}

/**
 * Fits a panel of the given unscaled size into the free area, always wholly on screen (right <= w,
 * bottom <= h, a margin from each edge). A fixed panel is scaled to fit, at MIN_PANEL_SCALE or
 * more when it can be (first under the full top reserve, then under the Scrap counter only), and
 * less only when even that cannot fit. A scrolling panel (`scroll`) keeps its scale at
 * MIN_PANEL_SCALE or more and is cut short instead; its body scrolls.
 */
export function fitPanel(
	viewport: { w: number; h: number },
	size: { w: number; h: number },
	place: PanelPlace,
	obstacles?: HudObstacles,
	scroll?: ScrollFit,
): PanelFit {
	let best: PanelFit | undefined;
	if (scroll !== undefined) {
		for (const area of panelAreas(viewport, obstacles)) {
			const fit = scrollFitIn(area, size, scroll.minHeight, place);
			if (better(best, fit)) best = fit;
		}
		return best as PanelFit;
	}
	for (const reserve of [TOP_RESERVE_PX, SHORT_TOP_RESERVE_PX]) {
		for (const area of panelAreas(viewport, obstacles, reserve)) {
			const fit = wholeFitIn(area, size, place);
			if (better(best, fit)) best = fit;
		}
		if (best !== undefined && best.scale >= MIN_PANEL_SCALE) return best;
	}
	return best as PanelFit;
}
