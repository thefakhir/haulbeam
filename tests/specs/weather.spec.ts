// Weather on the UTC clock, from the content tables: basis-point sums (weather and mutation,
// base and boosted), golden picks for ten fixed slots (independent Python reference), the window,
// prime time and the weekend Void Eclipse, the effective-date switch, 30-day frequencies against
// the analytically adjusted expectation, the weather bar, and the look tint rule.
import { BASIS_POINTS_TOTAL, checkBasisPoints, weightsOf } from "@haulbeam/rng";
import { utcHour, utcWeekday } from "@haulbeam/utc-schedule";
import {
	MUTATION_BASE_TABLE,
	MUTATION_BOOSTED_TABLES,
	WEATHERS,
	WEATHER_TABLES,
	WEATHER_VERSIONS,
	WeatherId,
	WeatherVersion,
} from "shared/content/generatedWeather";
import { ZONE_COLOURS, ZoneId, zoneLook } from "shared/look/zoneLook";
import {
	BAR_FULL_WIDTH,
	BAR_MARGIN,
	HudRect,
	centreHudRects,
	compactBarText,
	formatCountdown,
	weatherBarLayout,
	weatherBarView,
} from "shared/weather/bar";
import { mutationTableFor } from "shared/weather/mutations";
import { CLEAR, activeWeatherAt, nextWeathers, weatherAt, windowKey } from "shared/weather/schedule";
import { MAX_GRADE_MIX, MAX_KEY_CHANGE, withWeather } from "shared/weather/weatherLook";
import { describe, expect } from "./harness";
import { WEATHER_GOLDEN } from "./weather-golden";

// 2026-12-07 00:00:00 UTC, a Monday.
const MONDAY = 1796601600;
const LAUNCH: ReadonlyArray<WeatherVersion> = [{ effectiveFrom: 0, ...WEATHER_TABLES.launch_week }];
const STANDARD: ReadonlyArray<WeatherVersion> = [{ effectiveFrom: 0, ...WEATHER_TABLES.standard }];

function sumsTo10000(weights: ReadonlyArray<number>): boolean {
	return checkBasisPoints(weights) === undefined;
}

describe("weather and mutation tables", (it) => {
	it("every weather table and rule table sums to exactly 10,000 bp", () => {
		for (const [, t] of pairs(WEATHER_TABLES)) {
			expect(sumsTo10000(weightsOf(t.table))).toBe(true);
			for (const r of t.rules) if (r.table !== undefined) expect(sumsTo10000(weightsOf(r.table))).toBe(true);
		}
	});
	it("the base mutation table and every boosted one sum to exactly 10,000 bp", () => {
		expect(sumsTo10000(weightsOf(MUTATION_BASE_TABLE))).toBe(true);
		let boosted = 0;
		for (const w of WEATHERS) {
			if (w.boost === undefined) continue;
			boosted += 1;
			expect(sumsTo10000(weightsOf(mutationTableFor(w.id)))).toBe(true);
		}
		expect(boosted).toBe(5);
	});
	it("a boosted table multiplies only its mutation, and none gives up the difference", () => {
		for (const w of WEATHERS) {
			const boost = w.boost;
			if (boost === undefined) {
				expect(mutationTableFor(w.id)).toBe(MUTATION_BASE_TABLE);
				continue;
			}
			const boostedTable = mutationTableFor(w.id);
			let others = 0;
			MUTATION_BASE_TABLE.forEach((base, i) => {
				expect(boostedTable[i].id).toBe(base.id);
				if (base.id === "none") return;
				const want = base.id === boost.mutation ? base.weight * boost.multiplier : base.weight;
				expect(boostedTable[i].weight).toBe(want);
				others += want;
			});
			expect(boostedTable[0].weight).toBe(BASIS_POINTS_TOTAL - others);
		}
		expect(MUTATION_BOOSTED_TABLES.void_eclipse[5].weight).toBe(300);
	});
	it("launch week runs 10-minute slots with a 4-minute window until a dated version replaces it", () => {
		expect(WEATHER_VERSIONS.size()).toBe(1);
		expect(WEATHER_VERSIONS[0].name).toBe("launch_week");
		expect(WEATHER_VERSIONS[0].slotSeconds).toBe(600);
		expect(WEATHER_VERSIONS[0].windowSeconds).toBe(240);
		expect(WEATHER_TABLES.standard.slotSeconds).toBe(1200);
		expect(WEATHER_TABLES.standard.windowSeconds).toBe(360);
	});
});

describe("weatherAt", (it) => {
	it("matches the Python reference for ten fixed slots", () => {
		// [unix time, slot, roll, pick], written by tools/py/ref_rng.py (weather_pick) from its own
		// copy of the launch_week table (hash32("wx:" + slot) % 10000, prime time and weekend rules).
		const golden = WEATHER_GOLDEN;
		for (const [t, slot, roll, id] of golden) {
			const now = weatherAt(t);
			expect(now.slot.slot).toBe(slot);
			expect(now.slot.roll).toBe(roll);
			expect(now.slot.id).toBe(id);
		}
	});
	it("is pure and holds the weather only inside the window", () => {
		// 2026-12-07 10:10 starts a Solar Flare slot (golden above).
		const start = 1796638200;
		expect(activeWeatherAt(start)).toBe("solar_flare");
		expect(activeWeatherAt(start + 239)).toBe("solar_flare");
		expect(activeWeatherAt(start + 240)).toBe(CLEAR);
		expect(activeWeatherAt(start + 599)).toBe(CLEAR);
		expect(weatherAt(start + 100).secondsLeft).toBe(140);
		expect(weatherAt(start + 300).secondsLeft).toBe(0);
		expect(activeWeatherAt(start + 17)).toBe(activeWeatherAt(start + 17));
	});
	it("gives one window key per window and none while Clear", () => {
		const start = 1796638200;
		const a = windowKey(weatherAt(start + 1));
		expect(a !== undefined).toBe(true);
		expect(windowKey(weatherAt(start + 200))).toBe(a);
		expect(windowKey(weatherAt(start + 300))).toBe(undefined);
		expect(windowKey(weatherAt(1796639580)) === a).toBe(false);
	});
	it("prime time (14:00 and 01:00 UTC) is never Clear; on weekends it is the Void Eclipse", () => {
		for (const versions of [LAUNCH, STANDARD]) {
			for (let day = 0; day < 60; day++) {
				for (const hour of [1, 14]) {
					const t = MONDAY + day * 86400 + hour * 3600;
					const id = weatherAt(t, versions).slot.id;
					const weekend = utcWeekday(t) === 6 || utcWeekday(t) === 0;
					expect(id === CLEAR).toBe(false);
					expect(id === "void_eclipse").toBe(weekend);
				}
			}
		}
	});
	it("never picks the Void Eclipse outside the weekend rule", () => {
		for (let i = 0; i < 30 * 144; i++) {
			const t = MONDAY + i * 600;
			const id = weatherAt(t).slot.id;
			if (id === "void_eclipse") {
				expect(utcHour(t) === 14 || utcHour(t) === 1).toBe(true);
				expect(utcWeekday(t) === 6 || utcWeekday(t) === 0).toBe(true);
			}
		}
	});
	it("switches to a dated version on its own", () => {
		const SWITCH = MONDAY + 7 * 86400;
		const versions: ReadonlyArray<WeatherVersion> = [LAUNCH[0], { effectiveFrom: SWITCH, ...WEATHER_TABLES.standard }];
		expect(weatherAt(SWITCH - 1, versions).slot.end).toBe(SWITCH);
		expect(weatherAt(SWITCH - 1, versions).slot.end - weatherAt(SWITCH - 1, versions).slot.start).toBe(600);
		const after = weatherAt(SWITCH, versions).slot;
		expect(after.version).toBe(1);
		expect(after.end - after.start).toBe(1200);
		expect(after.windowEnd - after.start).toBe(360);
		// The same time under the standard table alone gives the same pick (only the version matters).
		expect(after.id).toBe(weatherAt(SWITCH, STANDARD).slot.id);
	});
});

/**
 * Observed share of each weather over `slots` consecutive slots from MONDAY, against the expected
 * share: the table's weights in plain slots, the prime-time table at 14:00 and 01:00 UTC, and the
 * Void Eclipse at weekend prime time.
 */
function frequencyGap(versions: ReadonlyArray<WeatherVersion>, slots: number): Map<WeatherId, number> {
	const v = versions[0];
	const counts = new Map<WeatherId, number>();
	const expected = new Map<WeatherId, number>();
	const prime = v.rules[1].table ?? [];
	for (let i = 0; i < slots; i++) {
		const t = MONDAY + i * v.slotSeconds;
		const id = weatherAt(t, versions).slot.id;
		counts.set(id, (counts.get(id) ?? 0) + 1);
		const onHour = t % 3600 === 0 && (utcHour(t) === 14 || utcHour(t) === 1);
		const weekend = utcWeekday(t) === 6 || utcWeekday(t) === 0;
		const used = onHour ? (weekend ? [{ id: "void_eclipse" as WeatherId, weight: 10000 }] : prime) : v.table;
		for (const e of used) expected.set(e.id, (expected.get(e.id) ?? 0) + e.weight / 10000);
	}
	const gaps = new Map<WeatherId, number>();
	for (const w of WEATHERS) gaps.set(w.id, ((counts.get(w.id) ?? 0) - (expected.get(w.id) ?? 0)) / slots);
	return gaps;
}

describe("frequencies", (it) => {
	it("30 days of the launch-week table: every weather within 1% of its expected share", () => {
		for (const [id, gap] of frequencyGap(LAUNCH, 30 * 144)) {
			if (math.abs(gap) > 0.01) error(`${id} is off by ${gap * 100}%`);
		}
	});
	it("the standard table over the same 4,320 slots (60 days): every weather within 1%", () => {
		// 30 days of 20-minute slots is only 2,160 picks, where one standard deviation of an 18%
		// share is already 0.83%; a 1% bound there would pass or fail by chance of the start date.
		for (const [id, gap] of frequencyGap(STANDARD, 60 * 72)) {
			if (math.abs(gap) > 0.01) error(`${id} is off by ${gap * 100}%`);
		}
	});
	it("the standard table over 30 days stays within three standard deviations", () => {
		const n = 30 * 72;
		for (const [id, gap] of frequencyGap(STANDARD, n)) {
			const p = math.max(0.01, (WEATHER_TABLES.standard.table.find((e) => e.id === id)?.weight ?? 0) / 10000);
			const limit = 3 * math.sqrt((p * (1 - p)) / n);
			if (math.abs(gap) > limit) error(`${id} is off by ${gap * 100}% (limit ${limit * 100}%)`);
		}
	});
});

describe("weather bar", (it) => {
	it("formats countdowns", () => {
		expect(formatCountdown(252)).toBe("4:12");
		expect(formatCountdown(5)).toBe("0:05");
		expect(formatCountdown(0.2)).toBe("0:01");
		expect(formatCountdown(3852)).toBe("1:04:12");
		expect(formatCountdown(-3)).toBe("0:00");
	});
	it("shows the current weather and the next three, each later than the last", () => {
		const t = 1796638200 + 60; // inside the 10:10 Solar Flare window
		const view = weatherBarView(t);
		expect(view.current?.id).toBe("solar_flare");
		expect(view.current?.text).toBe("SOLAR FLARE · Solar-Flared x3 · 3:00 left");
		expect(view.next.size()).toBe(3);
		let last = t;
		for (const item of view.next) {
			expect(item.id === CLEAR).toBe(false);
			expect(item.seconds > 0).toBe(true);
			expect(t + item.seconds > last).toBe(true);
			last = t + item.seconds;
		}
		// 10:30 is the next Solar Flare and 10:40 an Ion Storm (golden picks above).
		expect(view.next[0].text).toBe("SOLAR FLARE in 19:00 · Solar-Flared x3");
		expect(view.next[1].text).toBe("ION STORM in 29:00 · Ionized x3");
	});
	it("shows no current weather between windows, and the same next weathers as the schedule", () => {
		const t = 1796638200 + 400;
		const view = weatherBarView(t);
		expect(view.current).toBe(undefined);
		const upcoming = nextWeathers(t, 3);
		view.next.forEach((item, i) => expect(item.id).toBe(upcoming[i].id));
	});
	it("writes the compact text as the weather now, else the next one, on two lines", () => {
		const during = 1796638200 + 60;
		expect(compactBarText(weatherBarView(during))).toBe("SOLAR FLARE · Solar-Flared x3\n3:00 left");
		const between = 1796638200 + 400;
		const upcoming = weatherBarView(between).next[0];
		expect(compactBarText(weatherBarView(between))).toBe(`${upcoming.name} · ${upcoming.boost}\nin ${formatCountdown(upcoming.seconds)}`);
		expect(compactBarText({ next: [] })).toBe(undefined);
	});
});

function overlaps(a: HudRect, b: HudRect): boolean {
	return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

describe("weather bar layout", (it) => {
	it("never covers the Scrap counter or the tension bar, from a small phone to a desktop", () => {
		for (const w of [568, 667, 740, 844, 932, 1011, 1012, 1280, 1920, 2560]) {
			const bar = weatherBarLayout(w);
			for (const panel of centreHudRects(w)) expect(overlaps(bar, panel)).toBe(false);
			expect(bar.x).toBe(BAR_MARGIN);
			expect(bar.width <= BAR_FULL_WIDTH).toBe(true);
		}
	});
	it("uses the compact bar on landscape phones and ends it above the tension bar", () => {
		for (const w of [667, 844, 932]) {
			const bar = weatherBarLayout(w);
			expect(bar.mode).toBe("compact");
			expect(bar.y + bar.height <= 80).toBe(true);
		}
		expect(weatherBarLayout(667).width).toBe(202);
		expect(weatherBarLayout(844).width).toBe(291);
	});
	it("uses the full 360 px bar with four rows on a desktop", () => {
		const bar = weatherBarLayout(1920);
		expect(bar.mode).toBe("full");
		expect(bar.width).toBe(360);
		expect(bar.height).toBe(114);
	});
});

describe("weather look", (it) => {
	function channels(hex: string): Array<number> {
		return [0, 1, 2].map((i) => tonumber(hex.sub(2 + i * 2, 3 + i * 2), 16) ?? 0);
	}
	it("never moves the key colour by more than 20%, and tints rim and fog only", () => {
		for (const [zone] of pairs(ZONE_COLOURS)) {
			for (const lite of [false, true]) {
				const base = zoneLook(zone as ZoneId, lite);
				for (const w of WEATHERS) {
					const look = withWeather(base, w.id);
					const before = channels(base.lighting.colorShiftTopHex);
					const after = channels(look.lighting.colorShiftTopHex);
					for (let i = 0; i < 3; i++) {
						if (math.abs(after[i] - before[i]) > before[i] * MAX_KEY_CHANGE + 1) {
							error(`${w.id} moves the ${zone} key by more than 20%`);
						}
					}
					expect(look.lighting.ambientHex).toBe(base.lighting.ambientHex);
					expect(look.lighting.brightness).toBe(base.lighting.brightness);
					// Bloom may grow (Solar Flare) but its threshold never moves, so painted
					// surfaces still never bloom; the grade tint stays within MAX_GRADE_MIX of white.
					expect(look.bloom.threshold).toBe(base.bloom.threshold);
					expect(look.bloom.intensity >= base.bloom.intensity).toBe(true);
					if (w.id !== "solar_flare") expect(look.bloom.intensity).toBe(base.bloom.intensity);
					const tint = channels(look.colorCorrection.tintHex);
					for (let i = 0; i < 3; i++) expect(tint[i] >= math.floor(255 * (1 - MAX_GRADE_MIX))).toBe(true);
					// A weather shows in the rim or the fog (the Rust Moon rim is already Solar Flare
					// orange, so there only the fog moves).
					if (w.boost !== undefined) {
						const rimMoved = look.lighting.colorShiftBottomHex !== base.lighting.colorShiftBottomHex;
						const fogMoved = look.atmosphere.colorHex !== base.atmosphere.colorHex;
						expect(rimMoved || fogMoved).toBe(true);
					}
				}
			}
		}
	});
	it("leaves the look alone when Clear", () => {
		const base = zoneLook("dockRing", false);
		expect(withWeather(base, CLEAR)).toBe(base);
	});
});
