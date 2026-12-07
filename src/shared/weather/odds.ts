// Odds viewer sections for the weather: the weather pick of the table in force (and of each of its
// rules), and the mutation table during each boosting weather. Built from the same generated
// tables the schedule and the roller use. Pure: no Roblox services.
import { OddsRow, OddsSection, PARTS_TOTAL, formatOneIn, formatPercent, mutationSection } from "shared/collection/odds";
import {
	MUTATION_BASE_TABLE,
	MUTATION_BOOSTED_TABLES,
	MutationRollId,
	WEATHERS,
	WEATHER_VERSIONS,
	WeatherRule,
	WeatherVersion,
	WeatherId,
	WeightedEntry,
} from "shared/content/generatedWeather";
import { versionIndexAt } from "@haulbeam/utc-schedule";
import { boostText } from "./mutations";
import { weatherOf } from "./schedule";

const PARTS_PER_BP = 10000;
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function weatherRow(id: WeatherId, parts: number): OddsRow {
	const w = weatherOf(id);
	return {
		id,
		label: w.displayName,
		parts,
		percentText: formatPercent(parts),
		oneInText: formatOneIn(parts),
		detail: boostText(id),
		colorHex: w.colorHex,
	};
}

function weatherRows(entries: ReadonlyArray<WeightedEntry<WeatherId>>): Array<OddsRow> {
	const rows = new Array<OddsRow>();
	for (const e of entries) if (e.weight > 0) rows.push(weatherRow(e.id, e.weight * PARTS_PER_BP));
	return rows;
}

/** "10 min" or "1 h 30 min" for a whole number of seconds. */
export function formatMinutes(seconds: number): string {
	const minutes = math.floor(seconds / 60);
	if (minutes < 60) return `${minutes} min`;
	const h = math.floor(minutes / 60);
	const m = minutes % 60;
	return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** "14:00 and 01:00 UTC" (and " on Sat and Sun") for a rule. */
export function ruleWhen(rule: WeatherRule): string {
	const hours = rule.startHoursUtc.map((h) => string.format("%02d:00", h)).join(" and ");
	const days = rule.weekdaysUtc !== undefined ? ` on ${rule.weekdaysUtc.map((d) => DAY_NAMES[d]).join(" and ")}` : "";
	return `${hours} UTC${days}`;
}

/** The weather sections for the version in force at t. */
export function weatherOddsSections(t: number, versions: ReadonlyArray<WeatherVersion> = WEATHER_VERSIONS): Array<OddsSection> {
	const v = versions[versionIndexAt(versions, t)];
	const sections = new Array<OddsSection>();
	sections.push({
		title: "Weather",
		rows: weatherRows(v.table),
		note: `A new pick every ${formatMinutes(v.slotSeconds)} (UTC clock, same on every server); it lasts the first ${formatMinutes(v.windowSeconds)}.`,
	});
	// The first matching rule wins, so a later rule's note says it covers what earlier ones leave.
	v.rules.forEach((rule, i) => {
		const rows =
			rule.fixed !== undefined ? [weatherRow(rule.fixed, PARTS_TOTAL)] : weatherRows(rule.table ?? []);
		sections.push({
			title: `Weather at ${ruleWhen(rule)}`,
			rows,
			note: i > 0 ? "Where no rule above applies." : undefined,
		});
	});
	sections.push(mutationSection("Mutations, no weather", MUTATION_BASE_TABLE));
	for (const w of WEATHERS) {
		const boosted = (MUTATION_BOOSTED_TABLES as { readonly [K in WeatherId]?: ReadonlyArray<WeightedEntry<MutationRollId>> })[w.id];
		if (boosted !== undefined) sections.push(mutationSection(`Mutations during ${w.displayName}`, boosted));
	}
	return sections;
}
