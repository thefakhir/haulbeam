// The first session (slice 8): where it happens, the scripted catches and their truthful odds,
// the Rare's Beam Power wall, the guide's first-upgrade price, the airlock and the Decommission
// banner, and a fresh profile played through every beat with the onboarding funnel recorded.
import { audit, mintScrap } from "@haulbeam/ledger";
import { oddsViewerData, PARTS_TOTAL } from "shared/collection/odds";
import { toBotFields } from "shared/collection/bot";
import { isRareOrBetter } from "shared/collection/analytics";
import { baseTables } from "shared/collection/tables";
import { modelOf } from "shared/collection/catalog";
import { buildRevealPayload, parseRevealPayload, revealCardView } from "shared/collection/reveal";
import { CAPACITOR, DOCK, TOW, TRAINING, UPGRADES, WRECK_TYPES } from "shared/content/generated";
import { ONBOARDING } from "shared/content/generatedOnboarding";
import { SOURCE_INCOME } from "shared/economy/income";
import { rebootBot, rolledBot } from "shared/fleet/fleet";
import { plotOrigin, plotSize } from "shared/fleet/layout";
import { CountingIds } from "shared/ids";
import { botCount, newProfile } from "shared/profile/schema";
import { CENTRAL_BAY, plotBay } from "shared/tow/bay";
import { distance, vec } from "shared/tow/vec";
import { buyUpgrade, maxPadCount } from "shared/training/upgrades";
import { beamPowerGain, towSpeedFor } from "shared/training/weight";
import { insideBay, validateTowLock } from "shared/towserver/validation";
import {
	AIRLOCK_POSITION,
	DECOMMISSION_BANNER,
	airlockSign,
	airlockState,
	decommissionBanner,
	decommissionThreshold,
	unsealsNow,
} from "shared/tutorial/airlock";
import { rollBot } from "shared/collection/roll";
import { dockBeat } from "shared/tutorial/dock";
import { FIRST_WRECK_SWAY_STUDS, RARE_BAY_CLEARANCE, allBays, clearOfBays, driftClear, plotAreas, firstWreckPosition, rareDrift, rareDriftClear, spawnPose } from "shared/tutorial/layout";
import { keptGuidePrice, tutorialPrice, upgradeCost } from "shared/tutorial/price";
import { TUTORIAL_BONUS, scriptedCatchFor, scriptedRoll, scriptedTables, tutorialOdds } from "shared/tutorial/scripted";
import { TutorialContext, TutorialEvent, TutorialStep, stepTutorial, wallHoldsClaim } from "shared/tutorial/steps";
import { describe, expect } from "./harness";

const PLOTS = DOCK.plotCount;

function sumWeights(rows: ReadonlyArray<{ readonly weight: number }>): number {
	let total = 0;
	for (const r of rows) total += r.weight;
	return total;
}

describe("spawn point and the first wreck", (it) => {
	it("spawns beside the player's own dock, facing its bay, on the deck", () => {
		for (let i = 0; i < PLOTS; i++) {
			const pose = spawnPose(i);
			const bay = plotBay(i);
			expect(pose.position.x).toBe(bay.centre.x);
			expect(pose.position.z - bay.centre.z).toBe(ONBOARDING.spawnFromBayStuds);
			expect(pose.facing.z).toBe(-1);
			// The slice-1 deck spans x -80..80 and z -80..180.
			expect(math.abs(pose.position.x) < 80 && pose.position.z > -80 && pose.position.z < 180).toBe(true);
		}
	});
	it("puts the first wreck within 6 studs in front, outside every bay, in beam reach", () => {
		for (let i = 0; i < PLOTS; i++) {
			const pose = spawnPose(i);
			const at = firstWreckPosition(pose);
			const flat = math.sqrt((at.x - pose.position.x) ** 2 + (at.z - pose.position.z) ** 2);
			expect(flat <= 6).toBe(true);
			expect(at.z < pose.position.z).toBe(true);
			for (let j = 0; j < PLOTS; j++) expect(insideBay(at, plotBay(j))).toBe(false);
			expect(insideBay(at, CENTRAL_BAY)).toBe(false);
			expect(validateTowLock({ wreckPosition: at, wreckClaimed: false, playerAlreadyTowing: false, characterPosition: pose.position }, TOW).ok).toBe(true);
		}
	});
	it("keeps the first wreck's whole sway outside every bay", () => {
		// A drift moves up to twice its amplitude from its rest point on each axis.
		for (let i = 0; i < PLOTS; i++) {
			const at = firstWreckPosition(spawnPose(i));
			expect(clearOfBays(at, allBays(), 2 * FIRST_WRECK_SWAY_STUDS)).toBe(true);
		}
	});
	it("keeps the spawn point off every dock plot", () => {
		const size = plotSize(maxPadCount(DOCK), DOCK.padSpacingStuds);
		for (let i = 0; i < PLOTS; i++) {
			const p = spawnPose(i).position;
			for (let j = 0; j < PLOTS; j++) {
				const o = plotOrigin(j);
				const onPlot = math.abs(p.x - o.x) <= size.x / 2 && math.abs(p.z - o.z) <= size.z / 2;
				expect(onPlot).toBe(false);
			}
		}
	});
	it("lets the Rare glide in from the side and stop in front of the player", () => {
		const pose = spawnPose(0);
		const path = rareDrift(pose);
		expect(path.to.x).toBe(pose.position.x);
		expect(path.to.z).toBe(pose.position.z - ONBOARDING.rare.aheadStuds);
		expect(math.abs(distance(path.from, path.to) - ONBOARDING.rare.sideStuds) < 1e-9).toBe(true);
		expect(distance(pose.position, path.to) <= TOW.beamLengthStuds).toBe(true);
	});
	it("keeps the Rare's rest point and drift out of every bay, in beam reach of the spawn point", () => {
		const bays = allBays();
		for (let i = 0; i < PLOTS; i++) {
			const pose = spawnPose(i);
			const path = rareDriftClear(pose, bays);
			expect(driftClear(path, bays, RARE_BAY_CLEARANCE)).toBe(true);
			// From the spawn point it rests and drifts over the walkway, not over a dock plot.
			expect(driftClear(path, plotAreas(), RARE_BAY_CLEARANCE)).toBe(true);
			for (const bay of bays) {
				expect(insideBay(path.to, bay)).toBe(false);
				expect(insideBay(path.from, bay)).toBe(false);
			}
			expect(distance(pose.position, path.to) <= TOW.beamLengthStuds).toBe(true);
			expect(
				validateTowLock({ wreckPosition: path.to, wreckClaimed: false, playerAlreadyTowing: false, characterPosition: pose.position }, TOW).ok,
			).toBe(true);
		}
	});
	it("keeps the Rare out of every bay wherever the reveal ends, even facing or inside a bay", () => {
		const bays = allBays();
		const facings = [vec(0, 0, -1), vec(1, 0, 0), vec(0, 0, 1), vec(-1, 0, 0), vec(0.6, 0, -0.8)];
		const check = (x: number, z: number) => {
			for (const facing of facings) {
				const path = rareDriftClear({ position: vec(x, 3, z), facing }, bays);
				expect(driftClear(path, bays, RARE_BAY_CLEARANCE)).toBe(true);
			}
		};
		// Standing in (or just beside) each bay after a dock, and a grid over the deck between the rows.
		for (const bay of bays) {
			check(bay.centre.x, bay.centre.z);
			check(bay.centre.x, bay.centre.z + bay.halfSize.z + 1);
			check(bay.centre.x, bay.centre.z - bay.halfSize.z - 1);
		}
		for (let x = -70; x <= 70; x += 10) for (let z = -70; z <= 170; z += 10) check(x, z);
		// The point helper agrees with the bay boxes.
		for (const bay of bays) expect(clearOfBays(bay.centre, bays, 0)).toBe(false);
	});
	it("a wreck held for one player cannot be locked by another", () => {
		const pose = spawnPose(0);
		const at = firstWreckPosition(pose);
		const verdict = validateTowLock(
			{ wreckPosition: at, wreckClaimed: false, playerAlreadyTowing: false, characterPosition: pose.position, reservedForOther: true },
			TOW,
		);
		expect(verdict.ok ? "ok" : verdict.reason).toBe("claimed");
	});
});

describe("scripted catches", (it) => {
	it("every scripted table gives one entry all 10,000 bp", () => {
		for (const kind of ["first", "rare"] as const) {
			const t = scriptedTables(kind);
			expect(sumWeights(t.rarity)).toBe(10000);
			expect(sumWeights(t.sizes)).toBe(10000);
			expect(sumWeights(t.variants)).toBe(10000);
			expect(sumWeights(t.models[t.rarity[0].id] ?? [])).toBe(10000);
			expect(t.label).toBe(TUTORIAL_BONUS);
		}
	});
	it("the ordinary roller gives the scripted first catch for any seed", () => {
		for (const seed of [0, 1, 7, 123456, 2147483646]) {
			const roll = scriptedRoll("first", seed);
			expect(roll.model).toBe(ONBOARDING.firstCatch.model);
			expect(roll.size).toBe(ONBOARDING.firstCatch.size);
			expect(roll.variant).toBe(ONBOARDING.firstCatch.variant);
			expect((roll.muts ?? []).join(",")).toBe("frosted");
		}
	});
	it("the scripted Rare is a Rare, with no mutation", () => {
		const roll = scriptedRoll("rare", 42);
		expect(roll.rarity).toBe("R");
		expect(isRareOrBetter(roll.rarity)).toBe(true);
		expect(roll.muts).toBe(undefined);
	});
	it("the first catch keeps its mutation on the bot and on the reveal card", () => {
		const roll = scriptedRoll("first", 9);
		expect(toBotFields(roll).muts.join(",")).toBe("frosted");
		const payload = parseRevealPayload(buildRevealPayload({ id: "b1", roll, rateBp: 8000 }));
		expect(payload !== undefined).toBe(true);
		if (payload) expect(revealCardView(payload).subtitle).toBe("Common · Small · Frosted!");
	});
	it("only the first dock and the guide's own Rare are scripted", () => {
		expect(scriptedCatchFor("grab", false)).toBe("first");
		expect(scriptedCatchFor("bring", false)).toBe("first");
		expect(scriptedCatchFor("rare", true)).toBe("rare");
		expect(scriptedCatchFor("rare_tow", true)).toBe("rare");
		expect(scriptedCatchFor("rare", false)).toBe(undefined);
		expect(scriptedCatchFor("first_catch", false)).toBe(undefined);
		expect(scriptedCatchFor("upgrade", true)).toBe(undefined);
		expect(scriptedCatchFor("done", false)).toBe(undefined);
	});
});

describe("Tutorial bonus in the odds viewer", (it) => {
	const base = oddsViewerData(baseTables("dock_ring"));
	it("labels the first catch while it is ahead, above the unchanged zone odds", () => {
		for (const step of ["grab", "bring"] as TutorialStep[]) {
			const data = tutorialOdds(step, base);
			expect((data.label ?? "").find(TUTORIAL_BONUS, 1, true)[0] !== undefined).toBe(true);
			expect(data.sections[0].title).toBe(TUTORIAL_BONUS);
			expect(data.sections[0].rows[0].parts).toBe(PARTS_TOTAL);
			expect(data.sections[0].rows[0].label).toBe("Rust Scuttler · Small · Frosted");
			expect(data.sections.size()).toBe(base.sections.size() + 1);
			for (let i = 0; i < base.sections.size(); i++) expect(data.sections[i + 1]).toBe(base.sections[i]);
		}
	});
	it("labels the Rare during the Rare steps", () => {
		const data = tutorialOdds("capacitor", base);
		expect(data.sections[0].rows[0].label).toBe(`${modelOf(ONBOARDING.rare.model).displayName} · Standard`);
		expect(data.sections[0].rows[0].detail).toBe("Rare");
	});
	it("shows the plain odds once no scripted catch is ahead", () => {
		for (const step of ["first_catch", "upgrade", "tows", "done"] as TutorialStep[]) expect(tutorialOdds(step, base)).toBe(base);
	});
});

describe("the Rare's Beam Power wall", (it) => {
	it("holds a dock claim on the guide's Rare below the wall, wherever the wreck is", () => {
		expect(wallHoldsClaim(true, 1)).toBe(true);
		expect(wallHoldsClaim(true, ONBOARDING.rare.minBeamPower - 1)).toBe(true);
		expect(wallHoldsClaim(true, 0 / 0)).toBe(true);
		expect(wallHoldsClaim(true, ONBOARDING.rare.minBeamPower)).toBe(false);
		expect(wallHoldsClaim(false, 1)).toBe(false);
	});
	const firstMass = WRECK_TYPES[ONBOARDING.firstWreck.wreckType].mass;
	const rareMass = WRECK_TYPES[ONBOARDING.rare.wreckType].mass;
	const afterFirst = beamPowerGain(firstMass, TRAINING);
	it("is above the Beam Power the first tow gives, and one perfect charge clears it", () => {
		expect(afterFirst < ONBOARDING.rare.minBeamPower).toBe(true);
		expect(afterFirst + CAPACITOR.perfectGain >= ONBOARDING.rare.minBeamPower).toBe(true);
	});
	it("the Rare is slower than walking before the charge and faster after it", () => {
		const before = towSpeedFor(rareMass, afterFirst, 0, TOW, TRAINING);
		const after = towSpeedFor(rareMass, ONBOARDING.rare.minBeamPower, 0, TOW, TRAINING);
		expect(before < 16).toBe(true);
		expect(after > before).toBe(true);
		// The first wreck follows a fresh player without strain.
		expect(towSpeedFor(firstMass, 0, 0, TOW, TRAINING) >= 16).toBe(true);
	});
});

describe("the guide's first-upgrade price", (it) => {
	const id = ONBOARDING.firstUpgrade.upgrade;
	const list = UPGRADES[id].levels[0].cost;
	it("is the Scrap held, between minCost and the list price", () => {
		expect(tutorialPrice(7, list)).toBe(7);
		expect(tutorialPrice(0, list)).toBe(ONBOARDING.firstUpgrade.minCost);
		expect(tutorialPrice(list + 500, list)).toBe(list);
		expect(tutorialPrice(0 / 0, list)).toBe(ONBOARDING.firstUpgrade.minCost);
	});
	it("applies only to the first level of the guide's upgrade", () => {
		expect(upgradeCost(id, 0, list, 7)).toBe(7);
		expect(upgradeCost(id, 1, UPGRADES[id].levels[1].cost, 7)).toBe(UPGRADES[id].levels[1].cost);
		expect(upgradeCost("beam_length", 0, UPGRADES.beam_length.levels[0].cost, 7)).toBe(UPGRADES.beam_length.levels[0].cost);
		expect(upgradeCost(id, 0, list, undefined)).toBe(list);
	});
	it("keeps the saved price over a rejoin, even after Scrap is spent elsewhere", () => {
		// Entering the step with 20 Scrap saves 20; spending down to 2 and rejoining keeps 20.
		const saved = keptGuidePrice("upgrade", undefined, 20, list);
		expect(saved).toBe(20);
		expect(keptGuidePrice("upgrade", saved, 2, list)).toBe(20);
		// A save in the step with no price takes it from the Scrap held; other steps keep none.
		expect(keptGuidePrice("upgrade", undefined, 2, list)).toBe(2);
		expect(keptGuidePrice("tows", 20, 2, list)).toBe(undefined);
		expect(keptGuidePrice("rare_tow", undefined, 2, list)).toBe(undefined);
	});
	it("burns exactly that price through the ledger's upgrade sink", () => {
		const data = newProfile();
		mintScrap(data, SOURCE_INCOME, 7);
		const price = upgradeCost(id, 0, list, tutorialPrice(data.scrap, list));
		const result = buyUpgrade(data, id, price);
		expect(result.ok).toBe(true);
		expect(data.scrap).toBe(0);
		expect(data.ledger.burned.upgrade).toBe(7);
		expect(audit(data, botCount(data)).ok).toBe(true);
	});
});

describe("airlock and Decommission banner", (it) => {
	const n = ONBOARDING.airlockTows;
	it("is sealed until the airlockTows-th tow, then shows the teaser while the daily is off", () => {
		expect(airlockState(n - 1, false)).toBe("sealed");
		expect(airlockState(n, false)).toBe("teaser");
		expect(airlockState(n, true)).toBe("open");
		expect(airlockState(n - 1, true)).toBe("sealed");
		expect(airlockSign("teaser", n).line).toBe("Derelict opens Saturday");
		expect(airlockSign("sealed", 3).line).toBe(`Tow ${n - 3} more ${n - 3 === 1 ? "wreck" : "wrecks"} to unseal`);
	});
	it("unseals exactly once, on the tow that reaches the count", () => {
		let hits = 0;
		for (let before = 0; before < 12; before++) if (unsealsNow(before, before + 1)) hits += 1;
		expect(hits).toBe(1);
		expect(unsealsNow(n - 1, n)).toBe(true);
	});
	it("stands at the airlock end of the deck, clear of the bays", () => {
		expect(AIRLOCK_POSITION.z < CENTRAL_BAY.centre.z - CENTRAL_BAY.halfSize.z).toBe(true);
		for (let i = 0; i < PLOTS; i++) expect(math.abs(AIRLOCK_POSITION.x - plotBay(i).centre.x) > 10).toBe(true);
	});
	it("shows the Decommission banner at the threshold only while Decommission is off", () => {
		const t = decommissionThreshold(0);
		expect(t).toBe(ONBOARDING.decommission.thresholdBase);
		expect(decommissionBanner(t - 1, 0, false)).toBe(undefined);
		expect(decommissionBanner(t, 0, false)).toBe(DECOMMISSION_BANNER);
		expect(decommissionBanner(t, 0, true)).toBe(undefined);
		expect(decommissionThreshold(1)).toBe(550000);
		expect(decommissionThreshold(1000) === decommissionThreshold(ONBOARDING.decommission.maxCount)).toBe(true);
		expect(decommissionThreshold(ONBOARDING.decommission.maxCount) < 2 ** 53).toBe(true);
	});
});

/**
 * A fresh profile played through every beat, with the same pure pieces the server uses. Each
 * dock goes through dockBeat, the function the server's Tutorial.onDock runs, so first_dock and
 * daily_unsealed come out in the server's order; an unscripted dock rolls the zone's own tables.
 * The rest of the funnel is a model of where the other services log it, not a test of them:
 * spawn at the character, first_lock on a lock (Tow), reveal_seen and rare_docked after the dock
 * (Fleet.onDocked), capacitor_used on a charge and first_upgrade on a purchase (Training), and
 * registry_open where the Registry slice will log it, after the first upgrade. The recorder keeps
 * the first of each name, as the server's logFunnel does.
 */
describe("a fresh profile through the first session", (it) => {
	it("hits every beat in order and fires funnel steps 1 to 9 in order", () => {
		const funnel = new Array<string>();
		const log = (name: string) => {
			if (!funnel.includes(name)) funnel.push(name);
		};
		const data = newProfile();
		const ids = new CountingIds("bot");
		const caps = { padCount: DOCK.padCount, storageCap: DOCK.storageCap };
		const list = UPGRADES[ONBOARDING.firstUpgrade.upgrade].levels[0].cost;
		let step: TutorialStep = data.tutorialStep as TutorialStep;
		const steps: TutorialStep[] = [step];
		const ctx = (rare: boolean): TutorialContext => ({
			rare,
			beamPower: data.beamPower,
			upgraded: (data.upgrades[ONBOARDING.firstUpgrade.upgrade] ?? 0) > 0,
			towsDocked: data.towsDocked,
		});
		const go = (event: TutorialEvent, rare = false) => {
			const after = stepTutorial(step, event, ctx(rare));
			if (after !== step) steps.push(after);
			step = after;
			// As the server does on entering a step (Tutorial.onEnter, then upkeep).
			data.tutorialUpgradePrice = keptGuidePrice(step, data.tutorialUpgradePrice, data.scrap, list);
		};
		let seed = 5;
		const dock = (rare: boolean, mass: number) => {
			const beat = dockBeat(step, rare, data.towsDocked, log);
			data.towsDocked = beat.towsDocked;
			seed += 1;
			const roll = beat.scripted !== undefined ? scriptedRoll(beat.scripted, seed) : rollBot(seed, baseTables("dock_ring"));
			go("docked", rare);
			expect(rebootBot(data, rolledBot(toBotFields(roll)), ids, caps, beamPowerGain(mass, TRAINING)).ok).toBe(true);
			log("reveal_seen");
			if (isRareOrBetter(roll.rarity)) log("rare_docked");
			return roll;
		};
		const light = WRECK_TYPES[ONBOARDING.firstWreck.wreckType].mass;
		const rareMass = WRECK_TYPES[ONBOARDING.rare.wreckType].mass;

		log("spawn");
		// Beat 1-2: grab the first wreck, bring it home; the first catch is the scripted one.
		go("locked");
		log("first_lock");
		const first = dock(false, light);
		expect(first.model).toBe(ONBOARDING.firstCatch.model);
		expect(step).toBe("first_catch");
		go("revealed");
		// Beat 3: the Rare overloads below its wall (its dock claim is held until then); one
		// perfect charge clears it.
		go("locked", true);
		expect(wallHoldsClaim(true, data.beamPower)).toBe(true);
		go("overloaded", true);
		expect(step).toBe("capacitor");
		data.beamPower += CAPACITOR.perfectGain;
		log("capacitor_used");
		go("charged");
		expect(step).toBe("rare_tow");
		expect(wallHoldsClaim(true, data.beamPower)).toBe(false);
		go("locked", true);
		// The first bot has earned some Scrap by the time the Rare docks.
		mintScrap(data, SOURCE_INCOME, 11);
		const rare = dock(true, rareMass);
		expect(rare.rarity).toBe("R");
		expect(step).toBe("upgrade");
		// Beat 4: the price is the Scrap held when the step started; income after it does not move it.
		expect(data.tutorialUpgradePrice).toBe(11);
		mintScrap(data, SOURCE_INCOME, 6);
		go("revealed");
		expect(data.tutorialUpgradePrice).toBe(11);
		const id = ONBOARDING.firstUpgrade.upgrade;
		const price = upgradeCost(id, 0, list, data.tutorialUpgradePrice);
		expect(price).toBe(11);
		expect(buyUpgrade(data, id, price).ok).toBe(true);
		expect(data.scrap).toBe(6);
		log("first_upgrade");
		go("upgraded");
		log("registry_open");
		expect(step).toBe("tows");
		expect(data.tutorialUpgradePrice).toBe(undefined);
		// Beat 5: tow until the airlock unseals.
		while (step !== "done") {
			go("locked");
			dock(false, light);
		}
		expect(data.towsDocked).toBe(ONBOARDING.airlockTows);
		expect(airlockState(data.towsDocked, false)).toBe("teaser");

		expect(steps.join(",")).toBe("grab,bring,first_catch,rare,capacitor,rare_tow,upgrade,tows,done");
		expect(funnel.join(",")).toBe(
			"spawn,first_lock,first_dock,reveal_seen,capacitor_used,rare_docked,first_upgrade,registry_open,daily_unsealed",
		);
		expect(audit(data, botCount(data)).ok).toBe(true);
	});
	it("logs first_dock before daily_unsealed on the tow that unseals the airlock", () => {
		const names = new Array<string>();
		const beat = dockBeat("tows", false, ONBOARDING.airlockTows - 1, (n) => names.push(n));
		expect(names.join(",")).toBe("first_dock,daily_unsealed");
		expect(beat.towsDocked).toBe(ONBOARDING.airlockTows);
		expect(beat.scripted).toBe(undefined);
		const later = new Array<string>();
		dockBeat("done", false, ONBOARDING.airlockTows, (n) => later.push(n));
		expect(later.join(",")).toBe("first_dock");
		expect(dockBeat("grab", false, 0, () => undefined).scripted).toBe("first");
		expect(dockBeat("rare_tow", true, 1, () => undefined).scripted).toBe("rare");
	});
});
