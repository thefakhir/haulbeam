// Income terms for size and variant (integer bp), a docked bot's rate, the roll-to-Bot mapper,
// rarity looks and the pulse budget, and the analytics rule.
import { NO_COLLECTION_ANALYTICS, isRareOrBetter, reportReveal } from "shared/collection/analytics";
import { fromBotFields, toBotFields } from "shared/collection/bot";
import { collectionTermsBp, sizeTermBp, variantTermBp } from "shared/collection/income";
import { MAX_BOT_OBJECTS, PulseBudget, lerpToWhite, lookExtraObjects, rarityLookPlan } from "shared/collection/looks";
import { BotRoll } from "shared/collection/roll";
import { ECONOMY } from "shared/content/generated";
import { RARITY_SETTINGS, SIZES, VARIANTS } from "shared/content/generatedCollection";
import { botRateBp } from "shared/economy/income";
import { rolledBot } from "shared/fleet/fleet";
import { describe, expect } from "./harness";

const ROLL: BotRoll = { model: "scuttler_rustback", rarity: "C", size: "colossal", variant: "prototype" };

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
	it("an unknown stored variant earns as Standard", () => {
		expect(variantTermBp("gold")).toBe(10000);
	});
});

describe("docked bot rate", (it) => {
	const rate = (roll: BotRoll) => botRateBp(rolledBot(toBotFields(roll)), ECONOMY);
	it("is base by rarity x size x variant, in bp of Scrap per second", () => {
		// Common base 1: a Colossal Prototype earns 1 x 2.2 x 2.0 = 4.4 Scrap/s.
		expect(rate(ROLL)).toBe(44000);
		// A Tiny Common earns 0.6 Scrap/s: kept in bp, so it never floors to 0.
		expect(rate({ ...ROLL, size: "tiny", variant: "standard" })).toBe(6000);
		// Legendary base 60, Standard size, Chrome 1.1x = 66 Scrap/s.
		expect(rate({ model: "walker_strider", rarity: "L", size: "standard", variant: "chrome" })).toBe(660000);
	});
	it("matches the size and variant terms for every pair in content", () => {
		for (const s of SIZES) {
			for (const v of VARIANTS) {
				const roll: BotRoll = { model: "walker_trekker", rarity: "E", size: s.id, variant: v.id };
				expect(rate(roll)).toBe(ECONOMY.baseByRarity.E * collectionTermsBp(roll));
			}
		}
	});
});

describe("Bot fields", (it) => {
	it("maps a roll to the profile's Bot fields and back", () => {
		const fields = toBotFields(ROLL);
		expect(fields.model).toBe("scuttler_rustback");
		expect(fields.size).toBe(22000);
		expect(fields.variant).toBe("prototype");
		expect(fields.muts.size()).toBe(0);
		const back = fromBotFields(fields);
		expect(back?.size).toBe("colossal");
		expect(back?.rarity).toBe("C");
	});
	it("refuses an unknown size bp", () => {
		expect(fromBotFields({ model: "walker_strider", size: 12345, variant: "standard" })).toBe(undefined);
	});
});

describe("rarity looks", (it) => {
	it("Legendary pulses from the tier gold to 30% white and has a PointLight; Lite drops both", () => {
		const full = rarityLookPlan("L", false);
		expect(full.pulse?.periodSeconds).toBe(1.6);
		expect(full.pulse?.lowLerp).toBe(0);
		expect(full.pulse?.peakLerp).toBe(0.3);
		expect(full.pointLight?.brightness).toBe(RARITY_SETTINGS.legendaryLightBrightness);
		const lite = rarityLookPlan("L", true);
		expect(lite.pulse).toBe(undefined);
		expect(lite.pointLight).toBe(undefined);
		// The glow colour is the same with and without Lite.
		expect(lite.glowHex).toBe(full.glowHex);
	});
	it("never pulses past 30% toward white", () => {
		expect(RARITY_SETTINGS.legendaryPulseLerpToWhite <= 0.3).toBe(true);
	});
	it("Epic gets one shell at 25% opacity, dropped in Lite; Common gets nothing extra", () => {
		expect(rarityLookPlan("E", false).shell?.opacity).toBe(0.25);
		expect(rarityLookPlan("E", false).shell?.scale).toBe(1.06);
		expect(rarityLookPlan("E", true).shell).toBe(undefined);
		const common = rarityLookPlan("C", false);
		expect(common.shell).toBe(undefined);
		expect(common.pulse).toBe(undefined);
		expect(common.pointLight).toBe(undefined);
		expect(common.glowHex).toBe("#B8C0CC");
	});
	it("lerps the Rare, Epic and Legendary glow 18% toward white", () => {
		expect(lerpToWhite("#000000", 0.5)).toBe("#808080");
		expect(lerpToWhite("#B46BFF", 0)).toBe("#B46BFF");
		expect(lerpToWhite("#B46BFF", 1)).toBe("#FFFFFF");
		expect(rarityLookPlan("R", false).glowHex).toBe(lerpToWhite("#B46BFF", 0.18));
		expect(rarityLookPlan("R", false).glowHex).toBe("#C286FF");
	});
	it("adds one object for the Epic shell and keeps a 11-part bot within 12", () => {
		expect(lookExtraObjects("E", 3)).toBe(1);
		expect(lookExtraObjects("E", 0)).toBe(0);
		expect(lookExtraObjects("L", 3)).toBe(0);
		expect(11 + lookExtraObjects("E", 2) <= MAX_BOT_OBJECTS).toBe(true);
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
		expect(isRareOrBetter("C")).toBe(false);
		expect(isRareOrBetter("U")).toBe(false);
		expect(isRareOrBetter("R")).toBe(true);
		expect(isRareOrBetter("L")).toBe(true);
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
		reportReveal(sink, { model: "walker_strider", rarity: "L", size: "tiny", variant: "standard" });
		expect(seen).toBe(2);
		expect(rare).toBe(1);
		reportReveal(NO_COLLECTION_ANALYTICS, ROLL);
	});
});
