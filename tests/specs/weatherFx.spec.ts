// What each weather shows on screen, per graphics tier (shared/weather/weatherFx.ts): every
// weather but Clear has a visible signature in every tier, the plans keep to the budget, and a
// meteor's path stays inside the view, in its upper half, at 30 degrees.
import { WEATHERS } from "shared/content/generatedWeather";
import { FX_BUDGET, FxTier, LOW_QUALITY_MAX, METEOR_ANGLE_DEG, fxTier, inView, meteorPath, weatherFxPlan } from "shared/weather/weatherFx";
import { describe, expect } from "./harness";

const TIERS: ReadonlyArray<FxTier> = ["full", "low", "lite"];

describe("fxTier", (it) => {
	it("puts Lite first, then a low saved graphics quality; Automatic counts as full", () => {
		expect(fxTier(true, 10)).toBe("lite");
		expect(fxTier(true, 0)).toBe("lite");
		expect(fxTier(false, 0)).toBe("full");
		expect(fxTier(false, 1)).toBe("low");
		expect(fxTier(false, LOW_QUALITY_MAX)).toBe("low");
		expect(fxTier(false, LOW_QUALITY_MAX + 1)).toBe("full");
	});
});

describe("weather FX plans", (it) => {
	it("gives every weather but Clear a signature in every tier, Lite included", () => {
		for (const w of WEATHERS) {
			for (const tier of TIERS) {
				const p = weatherFxPlan(w.id, tier);
				const shown = p.meteors !== undefined || p.motes !== undefined || p.arcs !== undefined || p.overlay !== undefined;
				expect(shown).toBe(w.id !== "clear");
			}
		}
	});
	it("keeps Lite to the screen overlay, the flash and at most two meteors (no particles, no arcs)", () => {
		for (const w of WEATHERS) {
			const p = weatherFxPlan(w.id, "lite");
			expect(p.motes === undefined).toBe(true);
			expect(p.arcs === undefined).toBe(true);
			expect((p.meteors?.maxActive ?? 0) <= 2).toBe(true);
		}
	});
	it("keeps every plan within the budget, and low never above full", () => {
		for (const w of WEATHERS) {
			const full = weatherFxPlan(w.id, "full");
			const low = weatherFxPlan(w.id, "low");
			for (const tier of TIERS) {
				const p = weatherFxPlan(w.id, tier);
				expect((p.meteors?.maxActive ?? 0) <= FX_BUDGET.meteors).toBe(true);
				expect((p.motes?.rate ?? 0) <= FX_BUDGET.moteRate).toBe(true);
				expect((p.arcs?.perBurst ?? 0) <= FX_BUDGET.arcsPerBurst).toBe(true);
				expect((p.overlay?.strength ?? 0) <= FX_BUDGET.overlayStrength).toBe(true);
				if (p.meteors) expect(p.meteors.gapMin > 0 && p.meteors.gapMin <= p.meteors.gapMax).toBe(true);
			}
			expect((low.meteors?.maxActive ?? 0) <= (full.meteors?.maxActive ?? 0)).toBe(true);
			expect((low.motes?.rate ?? 0) <= (full.motes?.rate ?? 0)).toBe(true);
		}
	});
	it("shows meteors for Meteor Shower and the flare for Solar Flare", () => {
		expect(weatherFxPlan("meteor_shower", "full").meteors !== undefined).toBe(true);
		expect(weatherFxPlan("solar_flare", "full").overlay?.kind).toBe("flare");
		expect(weatherFxPlan("solar_flare", "lite").overlay?.kind).toBe("flare");
	});
});

describe("meteorPath", (it) => {
	const views: ReadonlyArray<[number, number]> = [
		[70, 16 / 9],
		[70, 4 / 3],
		[70, 0.5],
		[50, 2.2],
	];
	const us = [0, 0.13, 0.5, 0.77, 0.999];
	it("stays inside the view from start to end, in its upper half", () => {
		for (const [fov, aspect] of views) {
			for (const u1 of us)
				for (const u2 of us)
					for (const u4 of [0.1, 0.9]) {
						const p = meteorPath(u1, u2, 0.5, u4, fov, aspect);
						const finish = {
							x: p.start.x + p.velocity.x * p.seconds,
							y: p.start.y + p.velocity.y * p.seconds,
							z: p.start.z + p.velocity.z * p.seconds,
						};
						expect(inView(p.start, fov, aspect)).toBe(true);
						expect(inView(finish, fov, aspect)).toBe(true);
						expect(p.start.y >= 0 && finish.y >= -1e-6).toBe(true);
					}
		}
	});
	it("falls at 30 degrees, either way across, and crosses a good share of the view", () => {
		const right = meteorPath(0.5, 0.5, 0.5, 0.1, 70, 16 / 9);
		const left = meteorPath(0.5, 0.5, 0.5, 0.9, 70, 16 / 9);
		expect(right.velocity.x > 0 && left.velocity.x < 0).toBe(true);
		const angle = math.deg(math.atan2(-right.velocity.y, math.abs(right.velocity.x)));
		expect(math.abs(angle - METEOR_ANGLE_DEG) < 1e-6).toBe(true);
		const hx = -right.start.z * math.tan(math.rad(35)) * (16 / 9);
		const across = math.abs(right.velocity.x * right.seconds);
		expect(across > hx * 0.6).toBe(true);
		expect(right.seconds >= 0.9 && right.seconds <= 1.4).toBe(true);
	});
});
