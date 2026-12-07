// The Credits page's rows, from the generated credits (art/assets.json -> credits.json ->
// shared/generated/art.ts). Pure: no Roblox services, so a Lune spec checks the order and that
// every CC-BY line is shown in full.

export interface CreditSection {
	readonly title: string;
	readonly lines: ReadonlyArray<string>;
}

export type CreditRow = { readonly kind: "title"; readonly text: string } | { readonly kind: "line"; readonly text: string };

/** Section titles then their lines, in order; empty sections are left out. */
export function creditRows(sections: ReadonlyArray<CreditSection>): CreditRow[] {
	const rows = new Array<CreditRow>();
	for (const s of sections) {
		if (s.lines.size() === 0) continue;
		rows.push({ kind: "title", text: s.title });
		for (const line of s.lines) rows.push({ kind: "line", text: line });
	}
	return rows;
}

/**
 * Settings pages. Slice 1b ships Credits; slice 2 adds Display (the Lite setting); the space suit
 * adds Suit ("Wear space suit"); slice 13 adds Social (the rare-catch feed's name opt-out).
 */
export type SettingsPage = "credits" | "display" | "suit" | "social";
export const SETTINGS_PAGES: ReadonlyArray<SettingsPage> = ["credits", "display", "suit", "social"];
export const SETTINGS_PAGE_TITLES: { readonly [K in SettingsPage]: string } = {
	credits: "Credits",
	display: "Display",
	suit: "Suit",
	social: "Social",
};
