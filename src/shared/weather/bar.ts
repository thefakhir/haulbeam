// The weather bar: the weather holding now (if any) and the next three weathers, as text the
// client draws. Pure: from the time alone, so the bar is the same on every client.
import { WEATHER_VERSIONS, WeatherId, WeatherVersion } from "shared/content/generatedWeather";
import { boostText } from "./mutations";
import { CLEAR, nextWeathers, weatherAt, weatherOf } from "./schedule";

/** How many upcoming weathers the bar shows. */
export const BAR_NEXT_COUNT = 3;

export interface WeatherBarItem {
	readonly id: WeatherId;
	/** "ION STORM" */
	readonly name: string;
	readonly colorHex: string;
	/** "Ionized x3" */
	readonly boost?: string;
	/** Seconds until it starts (upcoming) or ends (current). */
	readonly seconds: number;
	/** "ION STORM · Ionized x3 · 3:12 left" or "ION STORM in 4:12 · Ionized x3". */
	readonly text: string;
}

export interface WeatherBarView {
	readonly current?: WeatherBarItem;
	readonly next: ReadonlyArray<WeatherBarItem>;
}

/** "4:12", "0:05" or "1:04:12" from seconds (rounded up, so 0:00 shows only at the end). */
export function formatCountdown(seconds: number): string {
	const total = math.max(0, math.ceil(seconds));
	const h = math.floor(total / 3600);
	const m = math.floor((total % 3600) / 60);
	const s = total % 60;
	if (h > 0) return string.format("%d:%02d:%02d", h, m, s);
	return string.format("%d:%02d", m, s);
}

const FALLBACK_HEX = "#FFFFFF";

function item(id: WeatherId, seconds: number, current: boolean): WeatherBarItem {
	const w = weatherOf(id);
	const name = w.displayName.upper();
	const boost = boostText(id);
	const when = formatCountdown(seconds);
	const parts = current ? [name] : [`${name} in ${when}`];
	if (boost !== undefined) parts.push(boost);
	if (current) parts.push(`${when} left`);
	return { id, name, colorHex: w.colorHex ?? FALLBACK_HEX, boost, seconds, text: parts.join(" · ") };
}

export function weatherBarView(t: number, versions: ReadonlyArray<WeatherVersion> = WEATHER_VERSIONS): WeatherBarView {
	const now = weatherAt(t, versions);
	const upcoming = new Array<WeatherBarItem>();
	// A weather that has picked this slot but not started is impossible (it starts with the slot),
	// so the upcoming list begins with the next slot.
	for (const s of nextWeathers(t, BAR_NEXT_COUNT, versions)) upcoming.push(item(s.id, s.start - t, false));
	return { current: now.active !== CLEAR ? item(now.active, now.secondsLeft, true) : undefined, next: upcoming };
}
