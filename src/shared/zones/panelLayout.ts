// The ZONES menu panel's sizes: how tall each gate card is, how tall the whole panel is with all
// its cards, and the least height worth drawing it at. client/ui/ZoneGatePanel.ts draws the cards
// with these numbers and client/zoneClient.ts hands the totals to the menu rail, which cuts the
// panel to a short screen's height; the cards then scroll. Pure: no Roblox services.

/** A gate card's geometry, in unscaled pixels. */
export const GATE_CARD = {
	/** The card's width (the panel adds room for the scroll bar). */
	widthPx: 300,
	/** One text line: the title and each requirement. */
	linePx: 22,
	/** Above the title, and below the Unlock button. */
	padPx: 12,
	/** Between the title and the first requirement. */
	titleGapPx: 4,
	/** The progress bar's band. */
	progressPx: 14,
	/** The Unlock button: at least 40 px tall for a thumb. */
	buttonPx: 40,
	/** Between two cards. */
	gapPx: 8,
} as const;

/** The ZONES panel around the cards. */
export const ZONE_PANEL = {
	/** The title band above the cards; it leaves the top-right corner to the rail's X. */
	titlePx: 52,
	/** The scroll bar's width; the panel is this much wider than a card so the bar never covers one. */
	scrollBarPx: 6,
} as const;

/** One card's height for a card with this many requirement lines. */
export function gateCardHeight(lineCount: number): number {
	const c = GATE_CARD;
	return c.padPx + c.linePx + c.titleGapPx + math.max(0, lineCount) * c.linePx + c.progressPx + c.buttonPx + c.padPx;
}

/** The scrolling list's full height: every card and the gaps between them. */
export function gateListHeight(lineCounts: ReadonlyArray<number>): number {
	let total = 0;
	lineCounts.forEach((n, i) => {
		total += gateCardHeight(n) + (i > 0 ? GATE_CARD.gapPx : 0);
	});
	return total;
}

/** The whole panel's width: a card plus the scroll bar. */
export function zonePanelWidth(): number {
	return GATE_CARD.widthPx + ZONE_PANEL.scrollBarPx;
}

/** The whole panel's full height: the title band and every card. */
export function zonePanelHeight(lineCounts: ReadonlyArray<number>): number {
	return ZONE_PANEL.titlePx + gateListHeight(lineCounts);
}

/** The least height worth drawing the panel at: the title band and one card's title and button. */
export function zonePanelMinHeight(): number {
	return ZONE_PANEL.titlePx + gateCardHeight(0);
}
