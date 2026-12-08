// Evicting a bot from a dock pad (shared/fleet/evict): only the player's own docked bot, never
// while the profile is frozen, the bot burned through the ledger under the "evict" sink with both
// ledger invariants holding, the dock income recalculated, at most one bot moved and the freed
// pad taken by the next dock; a soulbound (Echo) bot may be evicted, after a second confirm, so
// Echo bots never fill the pads for good; plus the EvictBot payload and the dialog's words.
// Run: scripts/test-file.sh tests/specs/evict.spec.ts
import { audit } from "@haulbeam/ledger";
import { ECONOMY } from "shared/content/generated";
import { PLACEHOLDER_ROLLS } from "shared/content/generatedCollection";
import { botRateBp, dockRateBp } from "shared/economy/income";
import { isBotUid } from "shared/fleet/contract";
import {
	EVICT_SINK,
	canEvict,
	evictBot,
	evictConfirmWords,
	evictResultText,
	evictSecondWords,
	needsSecondConfirm,
} from "shared/fleet/evict";
import { placeholderBot, rebootBot } from "shared/fleet/fleet";
import { CountingIds } from "shared/ids";
import { RemoteGuardState } from "shared/net/guard";
import { EvictBot, SetFadeBots } from "shared/net/remotes";
import { ProfileV1, botCount, newProfile } from "shared/profile/schema";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

const CAPS = { padCount: 6, storageCap: 20 };

/** A profile with `n` bots (the first six on pads, the rest in storage), uids e1..en. */
function fleetOf(n: number): ProfileV1 {
	const data = newProfile();
	const ids = new CountingIds("e");
	for (let i = 0; i < n; i++) rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, CAPS);
	return data;
}

describe("evict refuses", (it) => {
	it("a bot the player does not own, with nothing changed", () => {
		const data = fleetOf(3);
		const before = data.docked.join(",");
		const r = evictBot(data, "someone-elses-bot");
		expect(r.ok ? "ok" : r.reason).toBe("missing");
		expect(data.docked.join(",")).toBe(before);
		expect(botCount(data)).toBe(3);
		expect(data.ledger.botsBurned).toBe(0);
	});
	it("while the profile is frozen", () => {
		const data = fleetOf(3);
		data.frozenReason = "ledger";
		const uid = data.docked[0];
		const r = evictBot(data, uid);
		expect(r.ok ? "ok" : r.reason).toBe("frozen");
		expect(data.bots[uid] !== undefined).toBe(true);
		expect(data.ledger.botsBurned).toBe(0);
	});
	it("a bot in storage (only pads are evicted from)", () => {
		const data = fleetOf(7);
		const onPad = new Set(data.docked);
		let stored = "";
		for (const [uid] of pairs(data.bots)) if (!onPad.has(uid)) stored = uid;
		const r = evictBot(data, stored);
		expect(r.ok ? "ok" : r.reason).toBe("not_docked");
		expect(botCount(data)).toBe(7);
	});
	it("a listed bot", () => {
		const data = fleetOf(2);
		data.bots[data.docked[0]].state = "listed";
		const listed = canEvict(data, data.docked[0]);
		expect(listed.ok ? "ok" : listed.reason).toBe("listed");
	});
});

describe("evicting a soulbound bot", (it) => {
	it("is allowed: every pad full of Echo bots can still take the next catch", () => {
		const data = fleetOf(CAPS.padCount);
		for (const uid of data.docked) data.bots[uid].bound = true;
		const ids = new CountingIds("n");
		// Every pad holds a soulbound bot: the next catch goes to storage.
		const stored = rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, CAPS);
		expect(stored.ok && stored.placed === "storage").toBe(true);
		const victim = data.docked[0];
		const r = evictBot(data, victim);
		expect(r.ok).toBe(true);
		expect(data.bots[victim] === undefined).toBe(true);
		expect(data.docked.size()).toBe(CAPS.padCount - 1);
		expect(audit(data, botCount(data)).ok).toBe(true);
		// The freed pad takes the next catch.
		const landed = rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, CAPS);
		expect(landed.ok && landed.placed === "pad").toBe(true);
	});
	it("asks a second time, whatever the rarity, and says it is an Echo bot", () => {
		expect(needsSecondConfirm(0, true)).toBe(true);
		expect(needsSecondConfirm(0, false)).toBe(false);
		const w = evictSecondWords("Rustback", "Common", true);
		expect(string.find(w.body, "Echo", 1, true)[0] !== undefined).toBe(true);
		expect(string.find(w.body, "Common", 1, true)[0] !== undefined).toBe(true);
	});
});

describe("evict", (it) => {
	it("burns the bot through the ledger under the evict sink; both invariants hold", () => {
		const data = fleetOf(4);
		const scrapBefore = data.scrap;
		const uid = data.docked[1];
		const r = evictBot(data, uid);
		expect(r.ok).toBe(true);
		expect(data.bots[uid] === undefined).toBe(true);
		expect(botCount(data)).toBe(3);
		expect(data.ledger.botsBurned).toBe(1);
		expect(data.ledger.botsBurnedBy?.[EVICT_SINK]).toBe(1);
		// No Scrap back.
		expect(data.scrap).toBe(scrapBefore);
		const a = audit(data, botCount(data));
		expect(a.botDelta).toBe(0);
		expect(a.scrapDelta).toBe(0);
		expect(a.ok).toBe(true);
	});
	it("recalculates the dock income without the bot", () => {
		const data = fleetOf(4);
		const before = dockRateBp(data, ECONOMY);
		const uid = data.docked[0];
		const rate = botRateBp(data.bots[uid], ECONOMY);
		evictBot(data, uid);
		expect(dockRateBp(data, ECONOMY)).toBe(before - rate);
	});
	it("moves at most one bot: the last pad's bot takes the freed pad", () => {
		const data = fleetOf(5);
		const [a, b, c, d, e] = [data.docked[0], data.docked[1], data.docked[2], data.docked[3], data.docked[4]];
		evictBot(data, b);
		expect(data.docked.join(",")).toBe([a, e, c, d].join(","));
	});
	it("evicting the last pad's bot moves nothing", () => {
		const data = fleetOf(3);
		const [a, b, c] = [data.docked[0], data.docked[1], data.docked[2]];
		evictBot(data, c);
		expect(data.docked.join(",")).toBe([a, b].join(","));
	});
	it("keeps stored bots in storage, so the next docked wreck lands on the freed pad", () => {
		const data = fleetOf(8);
		expect(data.docked.size()).toBe(6);
		evictBot(data, data.docked[2]);
		expect(data.docked.size()).toBe(5);
		const r = rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), new CountingIds("n"), CAPS);
		expect(r.ok && r.placed).toBe("pad");
		expect(data.docked.size()).toBe(6);
		expect(audit(data, botCount(data)).ok).toBe(true);
	});
	it("leaves the rest of the profile alone", () => {
		const data = fleetOf(2);
		data.zones = ["ice_belt"];
		data.beamPower = 9;
		evictBot(data, data.docked[0]);
		expect(data.zones.join(",")).toBe("ice_belt");
		expect(data.beamPower).toBe(9);
		expect(data.ledger.botsMinted).toBe(2);
	});
});

describe("EvictBot payload", (it) => {
	it("takes one GUID uid (36 characters, past the 32-character limit of other remotes)", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		const guid = "0F8FAD5B-D9CB-469F-A165-70867728950E";
		expect(isBotUid(guid)).toBe(true);
		expect(guard.check(1, EvictBot, [guid]).verdict).toBe("accept");
		for (const bad of [[], [guid, guid], [42], ["bad uid!"], [string.rep("a", 41)]]) {
			clock.advance(2);
			expect(guard.check(1, EvictBot, bad).verdict).toBe("reject");
		}
	});
	it("is an economy remote that needs an unfrozen, loaded profile", () => {
		expect(EvictBot.economy).toBe(true);
		expect(EvictBot.preconditions.includes("notFrozen")).toBe(true);
		expect(EvictBot.preconditions.includes("profileLoaded")).toBe(true);
	});
	it("SetFadeBots takes exactly one boolean", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		expect(guard.check(1, SetFadeBots, [false]).verdict).toBe("accept");
		clock.advance(2);
		expect(guard.check(1, SetFadeBots, [true]).verdict).toBe("accept");
		for (const bad of [[], ["on"], [1], [true, false]]) {
			clock.advance(2);
			expect(guard.check(1, SetFadeBots, bad).verdict).toBe("reject");
		}
	});
	it("a new profile fades blocking bots by default", () => {
		expect(newProfile().settings.fadeBots).toBe(true);
	});
});

describe("evict dialog", (it) => {
	it("asks a second time from Epic up", () => {
		// Ranks: C 0, U 1, R 2, E 3, L 4.
		expect(needsSecondConfirm(2)).toBe(false);
		expect(needsSecondConfirm(3)).toBe(true);
		expect(needsSecondConfirm(4)).toBe(true);
	});
	it("names the bot, its rarity and its income", () => {
		const w = evictConfirmWords("Rustback", "Rare", "+12 Scrap/s");
		expect(string.find(w.title, "Rustback", 1, true)[0] !== undefined).toBe(true);
		expect(string.find(w.body, "Rare", 1, true)[0] !== undefined).toBe(true);
		expect(string.find(w.body, "+12 Scrap/s", 1, true)[0] !== undefined).toBe(true);
		expect(string.find(evictSecondWords("Halo", "Legendary").body, "Legendary", 1, true)[0] !== undefined).toBe(
			true,
		);
	});
	it("explains a refusal", () => {
		expect(evictResultText(false, "Halo", "frozen")).toBe("Your account is being checked; evicting is paused.");
		expect(string.find(evictResultText(true, "Halo", ""), "evicted", 1, true)[0] !== undefined).toBe(true);
	});
});
