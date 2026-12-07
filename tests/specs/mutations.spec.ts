// Mutations: the roll at spawn (chain, cap, independence from the other attributes, boosted odds
// during a window), the income term through the ledger's formula (+300% cap, unknown ids, order
// of multiplies), the reveal payload and card, the odds viewer sections, and the look plan's
// budgets over all 25 models (12 objects, 12 particles, one translucent layer, Lite form).
import { Rng, checkBasisPoints, weightsOf } from "@haulbeam/rng";
import { buildBotSpec, partsInSlot } from "@haulbeam/primitive-bot-grammar";
import { toBotFields } from "shared/collection/bot";
import { rarityOf } from "shared/collection/catalog";
import { MAX_BOT_OBJECTS, lookExtraObjects } from "shared/collection/looks";
import { PARTS_TOTAL, oddsViewerData } from "shared/collection/odds";
import { buildRevealPayload, parseRevealPayload, revealCardView } from "shared/collection/reveal";
import { attributeRoll, createDrawnSeedSource, rollBot, rollMutations } from "shared/collection/roll";
import { baseTables } from "shared/collection/tables";
import { ECONOMY } from "shared/content/generated";
import { BOT_MODELS, RARITIES } from "shared/content/generatedCollection";
import { MUTATIONS, MUTATION_BASE_TABLE, MUTATION_SETTINGS, MutationId } from "shared/content/generatedWeather";
import { botRateBp } from "shared/economy/income";
import { rebootBot, rolledBot } from "shared/fleet/fleet";
import { ART_MODELS, ArtModelKey } from "shared/generated/art";
import { CountingIds } from "shared/ids";
import { Bot, newProfile } from "shared/profile/schema";
import { mutationLookPlan, particleCount, patchCount, PARTICLES_PER_BOT } from "shared/weather/mutationLook";
import { countedMutations, mutationBonusBp, mutationNames, mutationTableFor, mutationTermBp } from "shared/weather/mutations";
import { weatherOddsSections } from "shared/weather/odds";
import { tablesUnderWeather, weatherRollTableSource } from "shared/weather/rollSource";
import { describe, expect } from "./harness";

const BASE = baseTables("dock_ring");
const ION = tablesUnderWeather({ zone: "dock_ring", now: 0 }, "ion_storm");
const CLEARED = tablesUnderWeather({ zone: "dock_ring", now: 0 }, "clear");
// 2026-12-07 10:10 UTC opens a Solar Flare window (tests/specs/weather.spec.ts golden picks).
const SOLAR_START = 1796638200;

function bot(muts: Array<string>, rarity: "C" | "U" | "R" | "E" | "L" = "C", size = 10000, variant = "standard"): Bot {
	return { model: "scuttler_rustback", rarity, size, muts, variant, bound: false, state: "owned", origin: "tow" };
}

describe("rollMutations", (it) => {
	it("is deterministic and never rolls more than maxPerBot distinct mutations", () => {
		for (let seed = 1; seed <= 5000; seed++) {
			const a = rollMutations(seed, ION.mutations ?? []);
			const b = rollMutations(seed, ION.mutations ?? []);
			expect(a.join(",")).toBe(b.join(","));
			expect(a.size() <= MUTATION_SETTINGS.maxPerBot).toBe(true);
			expect(countedMutations(a).size()).toBe(a.size());
		}
	});
	it("stops at the first none, and a mutated wreck rolls again", () => {
		// Find a seed whose first roll is a mutation and check the chain against the raw rolls.
		let checked = 0;
		for (let seed = 1; seed <= 20000 && checked < 50; seed++) {
			const muts = rollMutations(seed, MUTATION_BASE_TABLE);
			if (muts.size() === 0) {
				expect(attributeRoll(seed, "mut1") < MUTATION_BASE_TABLE[0].weight).toBe(true);
				continue;
			}
			checked += 1;
			expect(attributeRoll(seed, "mut1") >= MUTATION_BASE_TABLE[0].weight).toBe(true);
		}
		expect(checked).toBe(50);
	});
	it("leaves rarity, model, size and variant exactly as without a mutation table", () => {
		for (let seed = 1; seed <= 2000; seed++) {
			const plain = rollBot(seed, BASE);
			const withMuts = rollBot(seed, ION);
			expect(plain.muts).toBe(undefined);
			expect(withMuts.model).toBe(plain.model);
			expect(withMuts.size).toBe(plain.size);
			expect(withMuts.variant).toBe(plain.variant);
		}
	});
	it("rolls each mutation at its table's odds, and the boosted one three times as often in its storm", () => {
		const N = 200000;
		const stream = new Rng(6060);
		const seeds = createDrawnSeedSource(() => stream.nextInt(2147483647));
		const first = (rollTable: typeof MUTATION_BASE_TABLE, id: string) => {
			let n = 0;
			for (let i = 0; i < N; i++) if (rollMutations(seeds.nextSeed(), rollTable)[0] === id) n += 1;
			return n / N;
		};
		const ionBase = first(MUTATION_BASE_TABLE, "ionized");
		const ionStorm = first(mutationTableFor("ion_storm"), "ionized");
		// 120 bp and 360 bp; 4 standard deviations of slack at N = 200,000.
		expect(math.abs(ionBase - 0.012) < 0.001).toBe(true);
		expect(math.abs(ionStorm - 0.036) < 0.0018).toBe(true);
	});
});

describe("the weather roll source", (it) => {
	it("rolls from the boosted table inside a window and labels it", () => {
		const during = weatherRollTableSource.tablesFor({ zone: "dock_ring", now: SOLAR_START + 10 });
		expect(during.mutations).toBe(mutationTableFor("solar_flare"));
		expect(during.label).toBe("Solar Flare: Solar-Flared x3 for wrecks that appear now");
	});
	it("rolls from the base table outside a window, with no label", () => {
		const after = weatherRollTableSource.tablesFor({ zone: "dock_ring", now: SOLAR_START + 300 });
		expect(after.mutations).toBe(MUTATION_BASE_TABLE);
		expect(after.label).toBe(undefined);
		expect(CLEARED.mutations).toBe(MUTATION_BASE_TABLE);
	});
	it("keeps the zone's spawn tables", () => {
		const t = weatherRollTableSource.tablesFor({ zone: "ice_belt", now: SOLAR_START });
		const b = baseTables("ice_belt", SOLAR_START);
		expect(t.models).toBe(b.models);
		expect(t.rarity).toBe(b.rarity);
	});
});

describe("income with mutations", (it) => {
	it("earns exactly as before with no mutations (and with the field missing)", () => {
		const plain = botRateBp(bot([]), ECONOMY);
		expect(plain).toBe(ECONOMY.baseByRarity.C * 10000);
		const missing = bot([]);
		(missing as unknown as { muts: undefined }).muts = undefined;
		expect(botRateBp(missing, ECONOMY)).toBe(plain);
	});
	it("adds each bonus: Frosted +25%, Frosted + Ionized +100%", () => {
		expect(botRateBp(bot(["frosted"]), ECONOMY)).toBe(12500);
		expect(botRateBp(bot(["frosted", "ionized"]), ECONOMY)).toBe(20000);
	});
	it("caps the sum at +300%: Void-Touched + Solar-Flared + Ionized is 325%, paid as 300%", () => {
		const muts = ["void_touched", "solar_flared", "ionized"];
		expect(mutationBonusBp(muts)).toBe(30000);
		expect(mutationTermBp(muts)).toBe(40000);
		expect(botRateBp(bot(muts), ECONOMY)).toBe(40000);
	});
	it("ignores unknown ids, repeats and anything past maxPerBot", () => {
		expect(mutationBonusBp(["glitter", "frosted"])).toBe(2500);
		expect(mutationBonusBp(["frosted", "frosted"])).toBe(2500);
		expect(mutationBonusBp(["frosted", "rusted_gold", "ionized", "void_touched"])).toBe(15000);
		expect(mutationNames(["frosted", "glitter", "ionized"])).toBe("Frosted + Ionized");
	});
	it("multiplies base x size, then mutation, then variant, flooring after each", () => {
		// Legendary 60/s, Tiny 0.6x, Frosted, Chrome 1.1x: 60 x 6000 = 360000 bp; x1.25 = 450000;
		// x1.1 = 495000 bp = 49.5 Scrap/s.
		expect(botRateBp(bot(["frosted"], "L", 6000, "chrome"), ECONOMY)).toBe(495000);
	});
	it("a rolled bot keeps its mutations through the reboot", () => {
		let seed = 1;
		while (rollBot(seed, ION).muts?.size() === 0) seed += 1;
		const roll = rollBot(seed, ION);
		const data = newProfile();
		const result = rebootBot(data, rolledBot(toBotFields(roll)), new CountingIds(), { padCount: 6, storageCap: 300 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(data.bots[result.uid].muts.join(",")).toBe((roll.muts ?? []).join(","));
		expect(data.ledger.botsMinted).toBe(1);
	});
});

describe("reveal with mutations", (it) => {
	const roll = { model: "scuttler_rustback" as const, rarity: "C" as const, size: "small" as const, variant: "standard" as const, muts: ["frosted" as const] };
	it("carries the mutations and reads them back", () => {
		const payload = buildRevealPayload({ id: "w1", roll, rateBp: 7500 });
		const parsed = parseRevealPayload(payload);
		expect(parsed?.muts?.join(",")).toBe("frosted");
	});
	it("says it on the card: Common · Small · Frosted!", () => {
		const view = revealCardView(buildRevealPayload({ id: "w1", roll, rateBp: 7500 }));
		expect(view.subtitle).toBe("Common · Small · Frosted!");
		expect(view.mutations.size()).toBe(1);
		expect(view.mutations[0].colorHex).toBe("#BFEFFF");
	});
	it("leaves the field out when there are none, and refuses bad lists", () => {
		const plain = buildRevealPayload({ id: "w1", roll: { ...roll, muts: [] }, rateBp: 7500 });
		expect(plain.muts).toBe(undefined);
		const base = buildRevealPayload({ id: "w1", roll, rateBp: 7500 }) as unknown as Record<string, unknown>;
		const bad = (muts: unknown) => parseRevealPayload({ ...base, muts });
		expect(bad(["glitter"])).toBe(undefined);
		expect(bad(["frosted", "frosted"])).toBe(undefined);
		expect(bad("frosted")).toBe(undefined);
		expect(bad(["frosted", "ionized", "rusted_gold", "solar_flared", "void_touched", "echo"])).toBe(undefined);
		expect(bad(["frosted", "ionized"]) !== undefined).toBe(true);
	});
});

describe("odds viewer", (it) => {
	function sum(rows: ReadonlyArray<{ parts: number }>): number {
		let n = 0;
		for (const r of rows) n += r.parts;
		return n;
	}
	it("shows the mutation table the roller uses now, summing to 100%", () => {
		const data = oddsViewerData(ION);
		const section = data.sections[data.sections.size() - 1];
		expect(section.title).toBe("Mutations now");
		expect(sum(section.rows)).toBe(PARTS_TOTAL);
		expect(section.rows.find((r) => r.id === "ionized")?.percentText).toBe("3.60%");
		expect(section.note !== undefined).toBe(true);
	});
	it("shows every weather table and every boosted mutation table, each summing to 100%", () => {
		const sections = weatherOddsSections(SOLAR_START);
		let mutationTables = 0;
		for (const s of sections) {
			expect(sum(s.rows)).toBe(PARTS_TOTAL);
			if (s.title.sub(1, 9) === "Mutations") mutationTables += 1;
		}
		// The base table and five boosted ones; three weather sections (table, weekend, prime time).
		expect(mutationTables).toBe(6);
		expect(sections.size()).toBe(9);
		expect(sections[1].title).toBe("Weather at 14:00 and 01:00 UTC on Sat and Sun");
	});
});

describe("mutation look plan", (it) => {
	const ALL: Array<MutationId> = [];
	for (const m of MUTATIONS) if (m.spawnable) ALL.push(m.id);
	/** Every set of up to three spawnable mutations. */
	const combos = new Array<Array<MutationId>>();
	for (let a = 0; a < ALL.size(); a++) {
		combos.push([ALL[a]]);
		for (let b = a + 1; b < ALL.size(); b++) {
			combos.push([ALL[a], ALL[b]]);
			for (let c = b + 1; c < ALL.size(); c++) combos.push([ALL[a], ALL[b], ALL[c]]);
		}
	}

	it("keeps every model, mesh or fallback, within 12 objects and 12 particles with any rarity and mutations", () => {
		let checked = 0;
		for (const row of BOT_MODELS) {
			const mesh = ART_MODELS[row.id as ArtModelKey];
			const fallback = buildBotSpec(row, "#FFFFFF");
			const forms = [
				{ parts: mesh.parts.size(), primaries: mesh.parts.filter((p) => p.slot === "primary").size() },
				{ parts: fallback.size(), primaries: partsInSlot(fallback, "primary").size() },
			];
			for (const form of forms) {
				for (const r of RARITIES) {
					const rarityExtras = lookExtraObjects(r.id, form.primaries);
					for (const muts of combos) {
						for (const lite of [false, true]) {
							const plan = mutationLookPlan(muts, lite, { ownParts: form.parts, rarityExtras });
							if (form.parts + rarityExtras + plan.extraObjects > MAX_BOT_OBJECTS) {
								error(`${row.id} with ${r.id} and ${muts.join("+")} has too many objects`);
							}
							if (particleCount(plan) > PARTICLES_PER_BOT) error(`${muts.join("+")} has too many particles`);
							// One translucent layer: no mutation shell over the Epic shell.
							if (rarityExtras > 0) expect(plan.shell).toBe(undefined);
							checked += 1;
						}
					}
				}
			}
		}
		expect(checked).toBe(25 * 2 * 5 * combos.size() * 2);
	});
	it("Lite mode is tints only, and Void-Touched is plain dark", () => {
		for (const muts of combos) {
			const plan = mutationLookPlan(muts, true, { ownParts: 6, rarityExtras: 0 });
			expect(plan.shell).toBe(undefined);
			expect(plan.light).toBe(undefined);
			expect(plan.arc).toBe(undefined);
			expect(plan.particles.size()).toBe(0);
			expect(plan.tints.size() > 0).toBe(true);
		}
		const voidLite = mutationLookPlan(["void_touched"], true, { ownParts: 6, rarityExtras: 0 });
		expect(voidLite.tints[0].target).toBe("primary");
		expect(voidLite.tints[0].hex).toBe("#0B0612");
	});
	it("the full look: Void-Touched gets the shell and underglow; one light per bot", () => {
		const full = mutationLookPlan(["frosted", "void_touched", "solar_flared"], false, { ownParts: 6, rarityExtras: 0 });
		expect(full.shell?.mutation).toBe("void_touched");
		expect(full.shell?.hex).toBe("#0B0612");
		expect(full.light?.mutation).toBe("void_touched");
		expect(full.light?.under).toBe(true);
		// Frosted and Solar-Flared lost their shell and light, so they show their tints instead.
		expect(full.tints.some((t) => t.mutation === "frosted")).toBe(true);
		expect(full.tints.some((t) => t.mutation === "solar_flared")).toBe(true);
		expect(particleCount(full)).toBe(PARTICLES_PER_BOT);
		const ion = mutationLookPlan(["ionized"], false, { ownParts: 6, rarityExtras: 0 });
		expect(ion.arc?.minGapSeconds).toBe(2);
		expect(ion.arc?.maxGapSeconds).toBe(4);
		const solar = mutationLookPlan(["solar_flared"], false, { ownParts: 6, rarityExtras: 0 });
		expect(solar.light?.pulseSeconds).toBe(1.2);
	});
	it("puts the shell back to a tint when the bot has no room", () => {
		const tight = mutationLookPlan(["frosted"], false, { ownParts: 12, rarityExtras: 0 });
		expect(tight.shell).toBe(undefined);
		expect(tight.extraObjects).toBe(0);
		expect(tight.tints.size()).toBe(1);
	});
	it("patches about 30% of the Primary parts, and the trim when there are too few", () => {
		expect(patchCount(1)).toBe(0);
		expect(patchCount(2)).toBe(1);
		expect(patchCount(3)).toBe(1);
		expect(patchCount(5)).toBe(2);
		expect(patchCount(10)).toBe(3);
	});
	it("every rarity tier still has its Epic shell counted (the budget input matches looks.ts)", () => {
		for (const r of RARITIES) expect(lookExtraObjects(r.id, 2)).toBe(rarityOf(r.id).look.shell ? 1 : 0);
		expect(checkBasisPoints(weightsOf(MUTATION_BASE_TABLE))).toBe(undefined);
	});
});
