// The weather on the UTC clock: which weather holds at a time, and the next ones. Every server
// and every client computes it from the time alone (servers with GetServerTimeNow, clients with
// Workspace:GetServerTimeNow()), so all of them agree with no remote. The tables and their
// versions are content (content/weathers.json5); the slot maths is @haulbeam/utc-schedule.
// Pure: no Roblox services.
import { ScheduleVersion, ScheduledSlot, inWindow, slotAt, upcomingSlots } from "@haulbeam/utc-schedule";
import { WEATHERS, WEATHER_VERSIONS, Weather, WeatherId, WeatherVersion } from "shared/content/generatedWeather";

/** The key prefix hashed for each slot's pick: hash32("wx:" + slot). */
export const WEATHER_KEY_PREFIX = "wx:";
/** The no-weather state. */
export const CLEAR: WeatherId = "clear";
/** How far ahead the weather bar looks for the next weathers, in slots. */
export const LOOKAHEAD_SLOTS = 144;

const weatherById = new Map<WeatherId, Weather>();
for (const w of WEATHERS) weatherById.set(w.id, w);

export function weatherOf(id: WeatherId): Weather {
	const w = weatherById.get(id);
	if (w === undefined) error(`weather: unknown weather ${id}`, 2);
	return w;
}

export function isWeatherId(value: unknown): value is WeatherId {
	return typeIs(value, "string") && weatherById.has(value as WeatherId);
}

/** The content versions in the shape the schedule package reads. */
export function scheduleVersions(versions: ReadonlyArray<WeatherVersion> = WEATHER_VERSIONS): ReadonlyArray<ScheduleVersion<WeatherId>> {
	return versions;
}

export type WeatherSlot = ScheduledSlot<WeatherId>;

/** What holds at one time. */
export interface WeatherNow {
	/** The slot containing the time, with the weather it picked. */
	readonly slot: WeatherSlot;
	/** The weather in force now: the slot's pick inside its window, otherwise Clear. */
	readonly active: WeatherId;
	/** Seconds until the active weather ends (0 when Clear). */
	readonly secondsLeft: number;
}

/** The weather at unix time t. */
export function weatherAt(t: number, versions: ReadonlyArray<WeatherVersion> = WEATHER_VERSIONS): WeatherNow {
	const slot = slotAt(scheduleVersions(versions), t, WEATHER_KEY_PREFIX);
	const holding = slot.id !== CLEAR && inWindow(slot, t);
	return { slot, active: holding ? slot.id : CLEAR, secondsLeft: holding ? slot.windowEnd - t : 0 };
}

/** The weather in force at t (Clear outside a window). */
export function activeWeatherAt(t: number, versions: ReadonlyArray<WeatherVersion> = WEATHER_VERSIONS): WeatherId {
	return weatherAt(t, versions).active;
}

/** The next `count` weather windows after the slot containing t (Clear slots are skipped). */
export function nextWeathers(
	t: number,
	count: number,
	versions: ReadonlyArray<WeatherVersion> = WEATHER_VERSIONS,
): Array<WeatherSlot> {
	return upcomingSlots(scheduleVersions(versions), t, WEATHER_KEY_PREFIX, count, (id) => id !== CLEAR, LOOKAHEAD_SLOTS);
}

/**
 * A key that changes once per weather window: "<slot>:<weather>" while a weather holds,
 * undefined while Clear. The server logs weather_present once per player per key.
 */
export function windowKey(now: WeatherNow): string | undefined {
	return now.active === CLEAR ? undefined : `${now.slot.slot}:${now.active}`;
}
