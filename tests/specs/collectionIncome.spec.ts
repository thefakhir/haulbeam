// Income terms for size and variant (integer bp), the roll-to-Bot mapper, rarity looks and the
// pulse budget, and the analytics rule.
import { NO_COLLECTION_ANALYTICS, isRareOrBetter, reportReveal } from "shared/collection/analytics";
import { fromBotFields, toBotFields } from "shared/collection/bot";
import {
	PLACEHOLDER_BASE_RATES,
	applyBp,
	collectionRate,
	collectionTermsBp,
	sizeTermBp,
	variantTermBp,
} from "shared/collection/income";
import { PulseBudget, rarityLookPlan } from "shared/collection/looks";
import { BotRoll } from "shared/collection/roll";
import { SIZES, VARIANTS } from "shared/content/generatedCollection";
import { describe, expect } from "./harness";

const ROLL: BotRoll = { model: "scuttler_rustback", rarity: "common", size: "colossal", variant: "prototype" };

describe("income terms", (it) => {
	it("size term is the size's multiplier in bp", () => {
		expect(sizeTermBp("tiny")).toBe(6000);
		expect(sizeTermBp("standard")).toBe(10000);
		expect(sizeTermBp("colossal")).toBe(22000);
	});
	it("variant term is the variant's multiplier in bp", () => {
		expect(variantTermBp("standard")).toBe(10000);
		expect(variantTermBp("chrome")).toBe(11000);
		expect(variantTermBp("inverted")).toBe(12000);
		expect(variantTermBp("prototype")).toBe(20000);
	});
	it("combines size x variant exactly for every pair in content", () => {
		expect(collectionTermsBp({ size: "colossal", variant: "prototype" })).toBe(44000);
		expect(collectionTermsBp({ size: "tiny", variant: "chrome" })).toBe(6600);
		for (const s of SIZES) {
			for (const v of VARIANTS) {
				const exact = (s.multiplierBp * v.multiplierBp) / 10000;
				expect(collectionTermsBp({ size: s.id, variant: v.id })).toBe(exact);
			}
		}
	});
	it("applyBp floors", () => {
		expect(applyBp(10, 6000)).toBe(6);
		expect(applyBp(1, 6000)).toBe(0);
		expect(applyBp(7, 11000)).toBe(7);
		expect(applyBp(123, 44000)).toBe(541);
	});
	it("applyBp refuses non-integers, negatives and products at or above 2^53", () => {
		expect(pcall(() => applyBp(1.5, 10000))[0]).toBe(false);
		expect(pcall(() => applyBp(-1, 10000))[0]).toBe(false);
		expect(pcall(() => applyBp(10, 0.5))[0]).toBe(false);
		expect(pcall(() => applyBp(2 ** 40, 2 ** 13))[0]).toBe(false);
		expect(pcall(() => applyBp(2 ** 39, 2 ** 13))[0]).toBe(true);
	});
	it("collectionRate multiplies the base rate by size and variant", () => {
		// Placeholder base: Common 10. 10 x 2.2 x 2.0 = 44.
		expect(collectionRate(ROLL, PLACEHOLDER_BASE_RATES)).toBe(44);
		expect(collectionRate(ROLL, {
				baseRateFor() {
					return 1000;
				},
			})).toBe(4400);
	});
});

describe("Bot fields", (it) => {
	it("maps a roll to PLAN 2.2's Bot fields and back", () => {
		const fields = toBotFields(ROLL);
		expect(fields.model).toBe("scuttler_rustback");
		expect(fields.size).toBe(22000);
		expect(fields.variant).toBe("prototype");
		expect(fields.muts.size()).toBe(0);
		const back = fromBotFields(fields);
		expect(back?.size).toBe("colossal");
		expect(back?.rarity).toBe("common");
	});
	it("refuses an unknown size bp", () => {
		expect(fromBotFields({ model: "walker_strider", size: 12345, variant: "standard" })).toBe(undefined);
	});
});

describe("rarity looks", (it) => {
	it("Legendary pulses and has a PointLight, dropped in Lite", () => {
		const full = rarityLookPlan("legendary", false);
		expect(full.pointLight).toBe(true);
		expect(full.pulseSeconds).toBe(1.6);
		const lite = rarityLookPlan("legendary", true);
		expect(lite.pointLight).toBe(false);
		expect(lite.pulseSeconds).toBe(1.6);
	});
	it("Epic gets one shell at 25% opacity; Common gets nothing extra", () => {
		expect(rarityLookPlan("epic", false).shellOpacity).toBe(0.25);
		const common = rarityLookPlan("common", false);
		expect(common.shellOpacity).toBe(undefined);
		expect(common.pulseSeconds).toBe(undefined);
		expect(common.pointLight).toBe(false);
		expect(common.eyeBrightness).toBe(1);
		expect(rarityLookPlan("rare", false).eyeBrightness > 1).toBe(true);
	});
	it("pulse budget caps at 40 per client and frees slots", () => {
		const budget = new PulseBudget();
		expect(budget.limit).toBe(40);
		let granted = 0;
		for (let i = 0; i < 50; i++) if (budget.tryAcquire()) granted++;
		expect(granted).toBe(40);
		expect(budget.tryAcquire()).toBe(false);
		budget.release();
		expect(budget.tryAcquire()).toBe(true);
		for (let i = 0; i < 100; i++) budget.release();
		expect(budget.inUse()).toBe(0);
	});
});

describe("collection analytics", (it) => {
	it("Rare and better count as rare docks", () => {
		expect(isRareOrBetter("common")).toBe(false);
		expect(isRareOrBetter("uncommon")).toBe(false);
		expect(isRareOrBetter("rare")).toBe(true);
		expect(isRareOrBetter("legendary")).toBe(true);
	});
	it("reportReveal sends reveal_seen always and rare_docked for Rare+", () => {
		let seen = 0;
		let rare = 0;
		const sink = {
			revealSeen() {
				seen++;
			},
			rareDocked() {
				rare++;
			},
		};
		reportReveal(sink, ROLL);
		reportReveal(sink, { model: "walker_strider", rarity: "legendary", size: "tiny", variant: "standard" });
		expect(seen).toBe(2);
		expect(rare).toBe(1);
		reportReveal(NO_COLLECTION_ANALYTICS, ROLL);
	});
});
