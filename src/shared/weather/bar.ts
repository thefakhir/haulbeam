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

/** Two short lines for the compact bar: "ION STORM · Ionized x3" over "3:12 left" (or "in 4:12"). */
export function compactBarText(view: WeatherBarView): string | undefined {
	const shown = view.current ?? view.next[0];
	if (shown === undefined) return undefined;
	const head = shown.boost !== undefined ? `${shown.name} · ${shown.boost}` : shown.name;
	const tail = view.current !== undefined ? `${formatCountdown(shown.seconds)} left` : `in ${formatCountdown(shown.seconds)}`;
	return `${head}\n${tail}`;
}

// ---- layout ---------------------------------------------------------------------------------
// The bar sits top left; the Scrap counter and the tension bar sit top centre. Their sizes are
// copied from client/ui/ScrapCounter.ts (230 x 64 at y 8) and client/ui/TensionBar.ts (260 x 30
// at y 80): change them here if those change. All three live in ScreenGuis with the default
// inset, so they share one coordinate space.

export interface HudRect {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export interface WeatherBarLayout extends HudRect {
	/** "full": now and the next three, one row each. "compact": one weather on two short lines. */
	readonly mode: "full" | "compact";
}

export const BAR_MARGIN = 8;
/** Space kept between the bar and a centred HUD panel. */
export const BAR_GAP = 8;
/** Wide enough for the longest full row, "SOLAR FLARE · Solar-Flared x3 · 3:00 left", at 16 px. */
export const BAR_FULL_WIDTH = 360;
/** 10 px padding, four 22 px rows, three 2 px gaps. */
export const BAR_FULL_HEIGHT = 10 * 2 + 22 * 4 + 2 * 3;
/** 8 px padding and two lines of text: ends at y 60, above the tension bar at y 80. */
export const BAR_COMPACT_HEIGHT = 8 * 2 + 18 * 2;
/** Narrowest compact bar; the text scales down to fit it. */
export const BAR_MIN_WIDTH = 150;

const SCRAP = { width: 230, y: 8, height: 64 };
const TENSION = { width: 260, y: 80, height: 30 };

/** The Scrap counter and the tension bar on a screen this wide. */
export function centreHudRects(viewportWidth: number): ReadonlyArray<HudRect> {
	return [SCRAP, TENSION].map((p) => ({ x: viewportWidth / 2 - p.width / 2, y: p.y, width: p.width, height: p.height }));
}

/**
 * Where the weather bar goes on a screen this wide. The full bar reaches below y 80, so it must
 * clear the tension bar; when it cannot, the compact bar (above y 80) only has to clear the Scrap
 * counter, and shrinks to the space left of it.
 */
export function weatherBarLayout(viewportWidth: number): WeatherBarLayout {
	const leftOf = (panelWidth: number) => viewportWidth / 2 - panelWidth / 2 - BAR_GAP - BAR_MARGIN;
	if (leftOf(TENSION.width) >= BAR_FULL_WIDTH) {
		return { mode: "full", x: BAR_MARGIN, y: BAR_MARGIN, width: BAR_FULL_WIDTH, height: BAR_FULL_HEIGHT };
	}
	const width = math.floor(math.clamp(leftOf(SCRAP.width), BAR_MIN_WIDTH, BAR_FULL_WIDTH));
	return { mode: "compact", x: BAR_MARGIN, y: BAR_MARGIN, width, height: BAR_COMPACT_HEIGHT };
}
