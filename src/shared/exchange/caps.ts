// The KZ-4 caps kept in the profile: fills per order, fills per UTC day and Salvage Scrap per UTC
// day. They live in the save, so leaving and rejoining (or hopping servers) never resets them.
// Pure: no Roblox services.
import { EXCHANGE, ExchangeConstants } from "shared/content/generatedExchange";
import { ExchangeCaps, emptyExchangeCaps } from "shared/profile/schema";
import { slotAt } from "./board";

const SECONDS_PER_DAY = 86400;

function pad2(n: number): string {
	return n < 10 ? `0${n}` : tostring(n);
}

/**
 * The UTC day of unix time t as yyyymmdd. Civil-from-days (Howard Hinnant), so it needs no
 * os.date and gives the same answer in Lune and on Roblox.
 */
export function utcDay(t: number): string {
	const z = math.floor(t / SECONDS_PER_DAY) + 719468;
	const era = math.floor(z / 146097);
	const doe = z - era * 146097;
	const yoe = math.floor((doe - math.floor(doe / 1460) + math.floor(doe / 36524) - math.floor(doe / 146096)) / 365);
	const doy = doe - (365 * yoe + math.floor(yoe / 4) - math.floor(yoe / 100));
	const mp = math.floor((5 * doy + 2) / 153);
	const d = doy - math.floor((153 * mp + 2) / 5) + 1;
	const m = mp < 10 ? mp + 3 : mp - 9;
	const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
	return `${y}${pad2(m)}${pad2(d)}`;
}

function whole(value: unknown): number {
	return typeIs(value, "number") && value === value && value >= 0 && value % 1 === 0 && value < 2 ** 53 ? value : 0;
}

/** The slot of a fill-count key "<slot>:<index>", or undefined when the key is malformed. */
export function slotOfKey(key: string): number | undefined {
	const [slot] = string.match(key, "^(%d+):%d+$");
	return slot !== undefined ? tonumber(slot) : undefined;
}

/**
 * Caps read from a save: missing or malformed fields become their empty values (a save from
 * before slice 10 has none). Returns a fresh table; the caller stores it back.
 */
export function normalizeCaps(raw: unknown): ExchangeCaps {
	const out = emptyExchangeCaps();
	if (!typeIs(raw, "table")) return out;
	const r = raw as { [key: string]: unknown };
	out.day = typeIs(r.day, "string") && string.match(r.day, "^%d%d%d%d%d%d%d%d$")[0] !== undefined ? r.day : "";
	out.fillsToday = whole(r.fillsToday);
	out.salvageScrapToday = whole(r.salvageScrapToday);
	out.restockToday = whole(r.restockToday);
	if (typeIs(r.fills, "table")) {
		for (const [key, n] of pairs(r.fills as Map<unknown, unknown>)) {
			if (typeIs(key, "string") && slotOfKey(key) !== undefined && whole(n) > 0) out.fills[key] = whole(n);
		}
	}
	return out;
}

/**
 * The caps as they stand at unix time t: a later UTC day zeroes the day counters, and fill counts
 * of slots before t's slot are dropped (their orders are gone, and the map stays small).
 * An earlier day (a server whose clock is behind the one that saved) keeps the saved day and its
 * counters, so a clock difference between servers never resets the daily caps early.
 * yyyymmdd strings of the same length compare in date order; "" (never traded) is earlier than any.
 */
export function capsAt(raw: unknown, t: number, ex: ExchangeConstants = EXCHANGE): ExchangeCaps {
	const caps = normalizeCaps(raw);
	const today = utcDay(t);
	if (today > caps.day) {
		caps.day = today;
		caps.fillsToday = 0;
		caps.salvageScrapToday = 0;
		caps.restockToday = 0;
	}
	const slot = slotAt(t, ex);
	const kept: Record<string, number> = {};
	for (const [key, n] of pairs(caps.fills)) {
		const s = slotOfKey(key);
		if (s !== undefined && s >= slot) kept[key] = n;
	}
	caps.fills = kept;
	return caps;
}
