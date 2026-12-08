// The roll-table source with weather: the zone's spawn tables in force at spawn time, plus the
// mutation table of the weather holding at that moment (its boosted table during a window, the
// base table otherwise). The server rolls with it (server/services/Collection.ts) and the odds
// viewer reads the same source, so the odds on screen are the odds the server rolls with.
// Pure: no Roblox services.
import { RollContext, RollTableSource, RollTables, baseTables } from "shared/collection/tables";
import { WeatherId } from "shared/content/generatedWeather";
import { boostText, mutationTableFor } from "./mutations";
import { activeWeatherAt, weatherOf } from "./schedule";

/** "Ion Storm: Ionized x3 for wrecks that appear now" while a weather boosts; undefined when Clear. */
export function boostLabel(weather: WeatherId): string | undefined {
	const text = boostText(weather);
	if (text === undefined) return undefined;
	return `${weatherOf(weather).displayName}: ${text} for wrecks that appear now`;
}

/** The tables for a context under a given weather (the server passes the weather at spawn). */
export function tablesUnderWeather(context: RollContext, weather: WeatherId): RollTables {
	const base = baseTables(context.zone, context.now);
	return {
		rarity: base.rarity,
		models: base.models,
		sizes: base.sizes,
		variants: base.variants,
		mutations: mutationTableFor(weather),
		label: boostLabel(weather),
	};
}

/** The default source from slice 6 on: weather on the UTC clock decides the mutation table. */
export const weatherRollTableSource: RollTableSource = {
	tablesFor(context) {
		return tablesUnderWeather(context, activeWeatherAt(context.now));
	},
};
