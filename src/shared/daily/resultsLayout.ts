// Where the Daily Derelict results card goes, and how big (client DailyHud). While the card is up
// the run panel steps aside and a dim covers the view, so the card no longer starts under the
// panel: it is centred in the space between the top edge and the bottom of the screen, scaled to
// fit, and kept clear of the Leave button. With today's board on it, the board goes under the
// results, or beside them when that fits and keeps the text bigger (a phone held sideways), and
// its scrolling list shrinks (to three rows at least) before the text or the card would scroll.
// A wide card on a small screen reaches under the menu rail on the left (a phone held sideways):
// `overRail` says so, and DailyHud then hides the rail while the card is up (through the rail).
// Pure: no Roblox services.
import { RAIL } from "shared/ui/menuRail";

export const RESULTS_LAYOUT = {
	/** The results column's width, and the board column's width beside it. */
	cardW: 400,
	boardW: 300,
	/** Gap between the two columns. */
	gap: 12,
	/** Pixels kept free at every screen edge. */
	edge: 8,
	/** The card never shrinks below this (20 px lines stay 14 px). */
	minScale: 0.7,
	/** The Leave button's footprint at the bottom right (its left edge from the right, its top from the bottom). */
	leaveW: 144,
	leaveH: 64,
	/** One board row, and the fewest rows the board list keeps. */
	rowH: 22,
	minRows: 3,
	/** The menu rail's right edge, its open tab included (the rail is in the same HUD coordinates). */
	railRight: RAIL.leftPx + RAIL.widthPx + RAIL.tabRoomPx,
} as const;

export interface ResultsLayoutInput {
	/** The HUD's size in pixels (under the top bar inset). */
	readonly viewW: number;
	readonly viewH: number;
	/** The results' own height (title to the share row) at scale 1. */
	readonly resultsH: number;
	/** The board's heading lines, and the list height it wants (0 and 0: no board yet). */
	readonly boardHeadsH: number;
	readonly boardListH: number;
}

export interface ResultsLayout {
	/** 1: the board under the results; 2: beside them. */
	readonly columns: 1 | 2;
	readonly scale: number;
	/** The card's size at scale 1, and the board list's height in it. */
	readonly cardW: number;
	readonly cardH: number;
	readonly listH: number;
	/** The card's top edge, and the height it shows (less than cardH * scale only when it scrolls). */
	readonly top: number;
	readonly shownH: number;
	/** True when even this layout does not fit and the card scrolls. */
	readonly scroll: boolean;
	/** The card's left edge on screen (it is centred across the view). */
	readonly left: number;
	/** True when the card reaches under the menu rail, so the rail must be hidden while it is up. */
	readonly overRail: boolean;
}

interface Trial {
	readonly scale: number;
	readonly cardH: number;
	readonly listH: number;
	readonly avail: number;
	readonly fits: boolean;
}

function minList(wanted: number): number {
	const L = RESULTS_LAYOUT;
	return math.min(wanted, L.minRows * L.rowH + 4);
}

/** One layout tried against `avail` pixels of height. */
function trial(i: ResultsLayoutInput, columns: 1 | 2, avail: number): Trial {
	const L = RESULTS_LAYOUT;
	const width = columns === 1 ? L.cardW : L.cardW + L.gap + L.boardW;
	const widthScale = (i.viewW - L.edge * 2) / width;
	// The height the list cannot give up: the text keeps its size and the list shrinks first.
	const least = minList(i.boardListH);
	const fixed = columns === 1 ? i.resultsH + i.boardHeadsH + least : math.max(i.resultsH, i.boardHeadsH + least);
	const scale = math.clamp(math.min(avail / math.max(fixed, 1), widthScale), L.minScale, 1);
	const room = avail / scale;
	const listH = math.clamp(room - i.boardHeadsH - (columns === 1 ? i.resultsH : 0), least, i.boardListH);
	const cardH = columns === 1 ? i.resultsH + i.boardHeadsH + listH : math.max(i.resultsH, i.boardHeadsH + listH);
	return { scale, cardH, listH, avail, fits: cardH * scale <= avail + 0.5 };
}

/** True when a card this wide (scaled) reaches over the Leave button's column. */
function overLeave(i: ResultsLayoutInput, columns: 1 | 2, scale: number): boolean {
	const L = RESULTS_LAYOUT;
	const width = (columns === 1 ? L.cardW : L.cardW + L.gap + L.boardW) * scale;
	return i.viewW / 2 + width / 2 > i.viewW - L.leaveW;
}

/** Tries a column count: the full height first, else the height above the Leave button. */
function tryColumns(i: ResultsLayoutInput, columns: 1 | 2): Trial {
	const L = RESULTS_LAYOUT;
	const full = trial(i, columns, i.viewH - L.edge * 2);
	if (full.fits && !overLeave(i, columns, full.scale)) return full;
	return trial(i, columns, i.viewH - L.edge - L.leaveH);
}

export function resultsLayout(i: ResultsLayoutInput): ResultsLayout {
	const L = RESULTS_LAYOUT;
	const one = tryColumns(i, 1);
	let columns: 1 | 2 = 1;
	let pick = one;
	if (i.boardHeadsH + i.boardListH > 0) {
		// Beside the results when one column does not fit, or fits only with smaller text.
		const two = tryColumns(i, 2);
		if (two.fits && (!one.fits || two.scale > one.scale + 0.05)) {
			columns = 2;
			pick = two;
		}
	}
	const shownH = math.min(pick.cardH * pick.scale, pick.avail);
	const cardW = columns === 1 ? L.cardW : L.cardW + L.gap + L.boardW;
	const left = i.viewW / 2 - (cardW * pick.scale) / 2;
	return {
		columns,
		scale: pick.scale,
		cardW,
		cardH: pick.cardH,
		listH: pick.listH,
		top: L.edge + math.max(0, (pick.avail - shownH) / 2),
		shownH,
		scroll: !pick.fits,
		left,
		overRail: left < L.railRight,
	};
}
