// The Daily Derelict reward (shared/daily/rewards): once per UTC date through the ledger (source
// "daily"), the replay refusal for a late run, the streak and its stamps, personal bests, the
// Derelict Signal (Echo, soulbound) on the next tow, and that an Echo bot is never sold to KZ-4,
// salvaged, gifted or otherwise consumed (evicting it from its pad is allowed, see
// evict.spec.ts). Also the results card text.
// Run: scripts/test-file.sh tests/specs/dailyReward.spec.ts
import { audit } from "@haulbeam/ledger";
import { modelOf } from "shared/collection/catalog";
import { BOLT9 } from "shared/content/generatedBolt9";
import { DOCK } from "shared/content/generated";
import { ModelId } from "shared/content/generatedCollection";
import { RunResult } from "shared/daily/contract";
import { dateKeyOfDay, dayOfDateKey, utcDateKey } from "shared/daily/date";
import { resultLines } from "shared/daily/results";
import {
	REWARD_WINDOW_DAYS,
	SOURCE_DAILY,
	claimDailyReward,
	dropStreak,
	normalizeDailyState,
	recordPersonalBest,
	scrapFor,
	settleFinish,
	wornTrail,
} from "shared/daily/rewards";
import { ECHO, hasEcho, rebootWithSignal, withSignal } from "shared/daily/signal";
import { EXCHANGE } from "shared/content/generatedExchange";
import { boardFor, slotAt } from "shared/exchange/board";
import { fillOrder, salvage } from "shared/exchange/service";
import { assertOwnedAndFree, consumeBot } from "shared/fleet/consume";
import { canEvict, evictBot } from "shared/fleet/evict";
import { FleetCaps, rebootBot } from "shared/fleet/fleet";
import { CountingIds } from "shared/ids";
import { Bot, ProfileV1, botCount, newProfile } from "shared/profile/schema";
import { countedMutations } from "shared/weather/mutations";
import { describe, expect } from "./harness";

const CAPS: FleetCaps = { padCount: DOCK.padCount, storageCap: DOCK.storageCap };
/** 2026-12-09 as a day number, and its neighbours. */
const TODAY = dayOfDateKey("20261209")!;
const D = (offset: number) => dateKeyOfDay(TODAY + offset);

function ledgerOk(data: ProfileV1): boolean {
	return audit(data, botCount(data)).ok;
}

function botOf(id: ModelId, over: Partial<Bot> = {}): Bot {
	return { model: id, rarity: modelOf(id).rarity, size: 10000, muts: [], variant: "standard", bound: false, state: "owned", origin: "tow", ...over };
}

describe("dates", (it) => {
	it("parse and print yyyymmdd keys, and refuse what is not a real date", () => {
		expect(utcDateKey(0)).toBe("19700101");
		expect(dayOfDateKey("19700101")).toBe(0);
		expect(dateKeyOfDay(dayOfDateKey("20240229")!)).toBe("20240229");
		expect(dayOfDateKey("20230229") === undefined).toBe(true);
		expect(dayOfDateKey("2026129") === undefined).toBe(true);
		expect(dayOfDateKey("2026120a") === undefined).toBe(true);
		expect(dayOfDateKey("20261301") === undefined).toBe(true);
		expect(D(1)).toBe("20261210");
		expect(D(-9)).toBe("20261130");
	});
});

describe("the daily reward", (it) => {
	it("pays Scrap by Beam Power tier through the ledger as source daily, once per date", () => {
		const data = newProfile();
		data.beamPower = 50;
		const r = claimDailyReward(data, D(0), TODAY);
		expect(r.ok).toBe(true);
		const tier = scrapFor(50);
		expect(tier).toBe(1500);
		expect(data.scrap).toBe(tier);
		expect(data.ledger.minted[SOURCE_DAILY]).toBe(tier);
		expect(ledgerOk(data)).toBe(true);
		const again = claimDailyReward(data, D(0), TODAY);
		expect(!again.ok && again.reason === "rewarded").toBe(true);
		expect(data.scrap).toBe(tier);
	});
	it("scales with the highest tier reached and never passes the cap", () => {
		expect(scrapFor(0)).toBe(BOLT9.reward.scrapTiers[0].scrap);
		expect(scrapFor(39)).toBe(BOLT9.reward.scrapTiers[0].scrap);
		expect(scrapFor(150)).toBe(6000);
		expect(scrapFor(1e9) <= BOLT9.reward.capScrap).toBe(true);
	});
	it("refuses a replay: a late run for yesterday after yesterday was paid pays nothing", () => {
		const data = newProfile();
		expect(claimDailyReward(data, D(-1), TODAY - 1).ok).toBe(true);
		const scrap = data.scrap;
		// The runner finishes yesterday's course again after 00:00 UTC (it stays until empty).
		const late = claimDailyReward(data, D(-1), TODAY);
		expect(!late.ok && late.reason === "rewarded").toBe(true);
		expect(data.scrap).toBe(scrap);
		expect(data.daily.rewardedDates.size()).toBe(1);
	});
	it("pays a late run for yesterday when yesterday was not paid yet, once", () => {
		const data = newProfile();
		expect(claimDailyReward(data, D(-1), TODAY).ok).toBe(true);
		expect(claimDailyReward(data, D(0), TODAY).ok).toBe(true);
		const replay = claimDailyReward(data, D(-1), TODAY);
		expect(!replay.ok && replay.reason === "rewarded").toBe(true);
	});
	it("refuses dates older than the window (the set can no longer vouch for them) and future dates", () => {
		const data = newProfile();
		const old = claimDailyReward(data, D(-REWARD_WINDOW_DAYS), TODAY);
		expect(!old.ok && old.reason === "too_old").toBe(true);
		const future = claimDailyReward(data, D(1), TODAY);
		expect(!future.ok && future.reason === "future").toBe(true);
		const bad = claimDailyReward(data, "practice", TODAY);
		expect(!bad.ok && bad.reason === "bad_date").toBe(true);
		expect(data.scrap).toBe(0);
	});
	it("keeps only the last 3 days of rewarded dates", () => {
		const data = newProfile();
		for (let d = -6; d <= 0; d++) expect(claimDailyReward(data, D(d), TODAY + d).ok).toBe(true);
		expect(data.daily.rewardedDates.size()).toBe(REWARD_WINDOW_DAYS);
		expect(data.daily.rewardedDates.includes(D(-3))).toBe(false);
		expect(data.daily.rewardedDates.includes(D(0))).toBe(true);
	});
	it("refuses a payout that would take Scrap to 2^53, changing nothing", () => {
		const data = newProfile();
		data.scrap = 2 ** 53 - 10;
		data.ledger.drift = data.scrap;
		const r = claimDailyReward(data, D(0), TODAY);
		expect(!r.ok && r.reason === "mint_failed").toBe(true);
		expect(data.daily.rewardedDates.size()).toBe(0);
		expect(data.daily.signalPending).toBe(false);
	});
	it("arms the Derelict Signal", () => {
		const data = newProfile();
		expect(data.daily.signalPending).toBe(false);
		claimDailyReward(data, D(0), TODAY);
		expect(data.daily.signalPending).toBe(true);
	});
});

describe("the streak", (it) => {
	it("adds one for each next day and earns stamps at 3 and 7 days", () => {
		const data = newProfile();
		const earned = new Array<number>();
		for (let d = -6; d <= 0; d++) {
			const r = claimDailyReward(data, D(d), TODAY + d);
			if (r.ok) for (const s of r.newStamps) earned.push(s);
		}
		expect(data.daily.streak).toBe(7);
		expect(earned.size()).toBe(2);
		expect(earned[0]).toBe(3);
		expect(earned[1]).toBe(7);
		expect(wornTrail(data.daily)).toBe(BOLT9.streakTiers[1].trail);
	});
	it("a missed day drops one tier, not to zero; stamps are kept", () => {
		expect(dropStreak(10, 1)).toBe(3);
		expect(dropStreak(7, 1)).toBe(3);
		expect(dropStreak(5, 1)).toBe(0);
		expect(dropStreak(2, 1)).toBe(0);
		expect(dropStreak(20, 2)).toBe(3);
		expect(dropStreak(31, 1)).toBe(14);
		const data = newProfile();
		for (let d = -9; d <= -2; d++) claimDailyReward(data, D(d), TODAY + d); // 8 days in a row
		expect(data.daily.streak).toBe(8);
		// Yesterday missed: 8 drops to 3, then today adds one.
		claimDailyReward(data, D(0), TODAY);
		expect(data.daily.streak).toBe(4);
		expect(data.daily.stamps.includes(7)).toBe(true);
	});
	it("a late reward for an earlier date leaves the streak alone", () => {
		const data = newProfile();
		claimDailyReward(data, D(0), TODAY);
		const before = data.daily.streak;
		claimDailyReward(data, D(-1), TODAY);
		expect(data.daily.streak).toBe(before);
		expect(data.daily.lastStreakDate).toBe(D(0));
	});
});

describe("personal bests", (it) => {
	it("keep the fastest time per date and the last 14 dates", () => {
		const data = newProfile();
		expect(recordPersonalBest(data.daily, D(0), 200000, TODAY)).toBe(true);
		expect(recordPersonalBest(data.daily, D(0), 210000, TODAY)).toBe(false);
		expect(recordPersonalBest(data.daily, D(0), 190000, TODAY)).toBe(true);
		expect(data.daily.pb[D(0)]).toBe(190000);
		for (let d = -20; d < 0; d++) recordPersonalBest(data.daily, D(d), 100000, TODAY);
		let n = 0;
		for (const [k] of pairs(data.daily.pb)) {
			n++;
			expect(dayOfDateKey(k)! > TODAY - 14).toBe(true);
		}
		expect(n).toBe(14);
	});
	it("normalizes a damaged save", () => {
		const d = normalizeDailyState({ rewardedDates: ["20261209", "bad", 3], streak: -2, stamps: [3, 3, "x"], pb: { "20261209": 5, x: 1 }, signalPending: "yes" });
		expect(d.rewardedDates.size()).toBe(1);
		expect(d.streak).toBe(0);
		expect(d.stamps.size()).toBe(1);
		expect(d.pb["20261209"]).toBe(5);
		expect(d.signalPending).toBe(false);
		expect(normalizeDailyState(undefined).rewardedDates.size()).toBe(0);
	});
});

describe("the Derelict Signal", (it) => {
	it("puts Echo first, keeps the bot within the mutation limit, and makes it soulbound", () => {
		const b = withSignal(botOf("scuttler_rustback", { muts: ["frosted", "ionized", "solar_flared"] }));
		expect(b.muts[0]).toBe(ECHO);
		expect(countedMutations(b.muts).includes(ECHO)).toBe(true);
		expect(b.bound).toBe(true);
		expect(b.origin).toBe("daily");
		expect(hasEcho(b)).toBe(true);
		expect(withSignal(b).muts.filter((m) => m === ECHO).size()).toBe(1);
	});
	it("an Echo bot is never sold to KZ-4, salvaged, gifted or consumed; it may be evicted", () => {
		const data = newProfile();
		data.playSeconds = EXCHANGE.unlockPlaySeconds;
		const r = rebootBot(data, withSignal(botOf("scuttler_rustback")), new CountingIds("e"), CAPS, 0);
		if (!r.ok) error("storage full");
		const uid = r.uid;
		const ctx = { t: 1796644800, enabled: true };
		for (let i = 0; i < boardFor(slotAt(ctx.t)).size(); i++) {
			// The ownership guard runs before the want check, so every order refuses it as bound.
			const fill = fillOrder(data, slotAt(ctx.t), i, uid, ctx);
			expect(!fill.ok && fill.reason === "bound").toBe(true);
		}
		const sold = salvage(data, uid, ctx);
		expect(!sold.ok && sold.reason === "bound").toBe(true);
		expect(assertOwnedAndFree(data, uid).ok).toBe(false);
		expect(consumeBot(data, uid, "gift") === undefined).toBe(true);
		expect(botCount(data)).toBe(1);
		expect(ledgerOk(data)).toBe(true);
		// Evicting it destroys it for nothing (the pad frees up); the ledger counts the burn.
		expect(canEvict(data, uid).ok).toBe(true);
		expect(evictBot(data, uid).ok).toBe(true);
		expect(botCount(data)).toBe(0);
		expect(ledgerOk(data)).toBe(true);
	});
});

describe("the Signal on the next tow (Fleet.onDocked's rule)", (it) => {
	it("a waiting Signal is spent on the next real tow: Echo, bound, and the flag clears", () => {
		const data = newProfile();
		data.daily.signalPending = true;
		const r = rebootWithSignal(data, botOf("scuttler_rustback"), false, new CountingIds("s"), CAPS, 0);
		expect(r.result.ok && r.signal).toBe(true);
		expect(hasEcho(r.bot) && r.bot.bound).toBe(true);
		if (r.result.ok) expect(data.bots[r.result.uid].bound).toBe(true);
		expect(data.daily.signalPending).toBe(false);
		// The tow after that is an ordinary bot.
		const after = rebootWithSignal(data, botOf("scuttler_rustback"), false, new CountingIds("t"), CAPS, 0);
		expect(after.signal || after.bot.bound).toBe(false);
		expect(ledgerOk(data)).toBe(true);
	});
	it("a full storage keeps the Signal for the next tow", () => {
		const data = newProfile();
		data.daily.signalPending = true;
		const tiny: FleetCaps = { padCount: 1, storageCap: 1 };
		rebootBot(data, botOf("scuttler_rustback"), new CountingIds("f"), tiny, 0);
		const r = rebootWithSignal(data, botOf("scuttler_rustback"), false, new CountingIds("g"), tiny, 0);
		expect(!r.result.ok && r.result.reason === "storage_full").toBe(true);
		expect(r.signal).toBe(false);
		expect(data.daily.signalPending).toBe(true);
		expect(botCount(data)).toBe(1);
	});
	it("the first-session guide's scripted catch keeps its rolls and leaves the Signal waiting", () => {
		const data = newProfile();
		data.daily.signalPending = true;
		const r = rebootWithSignal(data, botOf("scuttler_rustback"), true, new CountingIds("h"), CAPS, 0);
		expect(r.result.ok).toBe(true);
		expect(r.signal || r.bot.bound || hasEcho(r.bot)).toBe(false);
		expect(data.daily.signalPending).toBe(true);
	});
	it("with no Signal waiting, a tow is ordinary", () => {
		const data = newProfile();
		const r = rebootWithSignal(data, botOf("scuttler_rustback"), false, new CountingIds("i"), CAPS, 0);
		expect(r.result.ok && !r.signal && !r.bot.bound).toBe(true);
	});
});

describe("settling a finish (Daily.payout's rule)", (it) => {
	it("the first finish of the date records the best time and pays once", () => {
		const data = newProfile();
		const first = settleFinish(data, false, D(0), TODAY, 200000);
		expect(first.newBest && first.bestMs === 200000).toBe(true);
		expect(first.reward !== undefined && first.reward.signal && first.unpaid === undefined).toBe(true);
		expect(data.daily.signalPending).toBe(true);
		const scrap = data.scrap;
		const again = settleFinish(data, false, D(0), TODAY, 150000);
		expect(again.reward === undefined && again.unpaid === "rewarded").toBe(true);
		expect(again.newBest && again.bestMs === 150000).toBe(true);
		expect(data.scrap).toBe(scrap);
		expect(ledgerOk(data)).toBe(true);
	});
	it("a frozen profile is not written: no best time, no reward, no Signal", () => {
		const data = newProfile();
		settleFinish(data, false, D(0), TODAY, 200000);
		const before = data.daily;
		const snapshot = { scrap: data.scrap, pb: data.daily.pb[D(0)], dates: data.daily.rewardedDates.size() };
		const frozen = settleFinish(data, true, D(0), TODAY, 100000);
		expect(frozen.unpaid).toBe("frozen");
		expect(frozen.reward === undefined && !frozen.newBest).toBe(true);
		expect(frozen.bestMs).toBe(200000);
		expect(data.daily === before).toBe(true);
		expect(data.daily.pb[D(0)]).toBe(snapshot.pb);
		expect(data.scrap).toBe(snapshot.scrap);
		const fresh = newProfile();
		const f = settleFinish(fresh, true, D(1), TODAY + 1, 90000);
		expect(f.unpaid === "frozen" && f.bestMs === 90000).toBe(true);
		expect(fresh.daily.pb[D(1)] === undefined && fresh.daily.rewardedDates.size() === 0 && fresh.scrap === 0).toBe(true);
	});
	it("says why nothing was paid: too old, future, bad date", () => {
		const data = newProfile();
		expect(settleFinish(data, false, D(-REWARD_WINDOW_DAYS), TODAY, 1000).unpaid).toBe("too_old");
		expect(settleFinish(data, false, D(1), TODAY, 1000).unpaid).toBe("future");
		expect(settleFinish(data, false, "2026x", TODAY, 1000).unpaid).toBe("bad_date");
		expect(data.scrap).toBe(0);
	});
	it("a second paid day before the next tow says the Signal was already waiting (they do not stack)", () => {
		const data = newProfile();
		const y = settleFinish(data, false, D(-1), TODAY, 1000);
		const t = settleFinish(data, false, D(0), TODAY, 1000);
		expect(y.reward !== undefined && y.reward.signal).toBe(true);
		expect(t.reward !== undefined && !t.reward.signal).toBe(true);
		expect(data.daily.signalPending).toBe(true);
		const lines = resultLines({
			timeMs: 1000, parMs: 1000, practice: false, date: D(0), boltMs: 2000, beatBolt: true, bestMs: 1000, newBest: true,
			reward: t.reward,
		});
		expect(lines.includes("Derelict Signal: one is already waiting for your next tow (Signals do not stack).")).toBe(true);
	});
});

describe("the results card", (it) => {
	const base: RunResult = {
		timeMs: 185000,
		parMs: 150000,
		practice: false,
		date: "20261209",
		boltMs: 200000,
		beatBolt: true,
		bestMs: 185000,
		newBest: true,
	};
	it("shows both times, the best, and what was paid", () => {
		const lines = resultLines({ ...base, reward: { scrap: 300, signal: true, streak: 3, newStamps: [3] } });
		expect(lines[0]).toBe("Your time 3:05.0   BOLT-9 3:20.0   (-0:15.0)");
		expect(lines[1].find("NEW BEST")[0] !== undefined).toBe(true);
		expect(lines.includes("Daily reward: +300 Scrap")).toBe(true);
		expect(lines.includes(`Streak stamp! ${BOLT9.streakTiers[0].displayName} unlocked.`)).toBe(true);
	});
	it("says why nothing was paid", () => {
		const lines = resultLines({ ...base, beatBolt: false, unpaid: "rewarded" });
		expect(lines[lines.size() - 1]).toBe("Today's reward is already yours. Best time still counts.");
	});
});
