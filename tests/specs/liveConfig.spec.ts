// Live config (Config_v1/flags): the tolerant parser, flag overrides, the refresh schedule with
// the MessagingService bump, the fail-safe on read errors, the self-retire timing and the
// unfreeze list clearing frozenReason once per ticket (and never with a stale ticket). A damaged
// field keeps its previous value, and a bump during a read is not lost.
// Run: scripts/test-file.sh tests/specs/liveConfig.spec.ts
import { mintScrap } from "@haulbeam/ledger";
import { FLAG_DEFAULTS } from "shared/content/generated";
import { CountingIds } from "shared/ids";
import {
	MAX_UNFREEZE_ENTRIES,
	UNFREEZE_TICKET_MAX_AGE_SECONDS,
	UNFREEZE_TICKET_MAX_AHEAD_SECONDS,
	defaultConfig,
	flagValue,
	parseLiveConfig,
	unfreezeTicketFor,
} from "shared/liveconfig/config";
import { RETIRE_WARN_SECONDS, RetireTimer, formatCountdown } from "shared/liveconfig/retire";
import {
	BUMP_MIN_GAP_SECONDS,
	LiveConfigState,
	REFRESH_SECONDS,
	RETRY_SECONDS,
	ReadOutcome,
} from "shared/liveconfig/state";
import { ProfileV1, newProfile } from "shared/profile/schema";
import { FREEZE_REASON, openProfile } from "shared/profile/session";
import { FakeClock } from "./fakes/fakeClock";
import { ProfileStoreFake } from "./fakes/profileStoreFake";
import { describe, expect } from "./harness";

const T0 = 1_800_000_000;

function value(raw: unknown): ReadOutcome {
	return { kind: "value", raw };
}

describe("live config parse", (it) => {
	it("refuses a value that is not a table", () => {
		expect(parseLiveConfig("on")).toBe(undefined);
		expect(parseLiveConfig(5)).toBe(undefined);
	});
	it("reads flag overrides, minContentVersion, unfreeze and rev", () => {
		const parsed = parseLiveConfig({
			flags: { "debug.grant": false },
			minContentVersion: 3,
			unfreeze: [{ userId: 42, ticket: 100 }],
			rev: 7,
		})!;
		expect(parsed.warnings.size()).toBe(0);
		expect(parsed.config.flags["debug.grant"]).toBe(false);
		expect(parsed.config.minContentVersion).toBe(3);
		expect(parsed.config.unfreeze.get(42)).toBe(100);
		expect(parsed.config.rev).toBe(7);
	});
	it("ignores unknown flags and keys written for a newer build", () => {
		const parsed = parseLiveConfig({ flags: { "weather.enabled": false, "debug.resetme": false }, antiCheat: {} })!;
		expect(parsed.config.flags["debug.resetme"]).toBe(false);
		expect(parsed.warnings.size()).toBe(1);
	});
	it("drops wrong-typed fields without dropping the rest", () => {
		const parsed = parseLiveConfig({
			flags: { "debug.grant": "off", "debug.resetme": false },
			minContentVersion: 1.5,
			unfreeze: [{ userId: -1, ticket: 5 }, { userId: 9, ticket: 0 }, "x", { userId: 9, ticket: 8 }],
		})!;
		expect(parsed.config.flags["debug.grant"]).toBe(undefined);
		expect(parsed.config.flags["debug.resetme"]).toBe(false);
		expect(parsed.config.minContentVersion).toBe(0);
		expect(parsed.config.unfreeze.get(9)).toBe(8);
		expect(parsed.config.unfreeze.size()).toBe(1);
		expect(parsed.warnings.size()).toBe(5);
	});
	it("a present but wrong-typed field keeps its previous value", () => {
		const previous = parseLiveConfig({
			flags: { "debug.grant": false },
			minContentVersion: 4,
			unfreeze: [{ userId: 3, ticket: 10 }],
		})!.config;
		const whole = parseLiveConfig({ flags: "off", minContentVersion: "5", unfreeze: 7 }, previous)!;
		expect(whole.config.flags["debug.grant"]).toBe(false);
		expect(whole.config.minContentVersion).toBe(4);
		expect(whole.config.unfreeze.get(3)).toBe(10);
		expect(whole.warnings.size()).toBe(3);
		const one = parseLiveConfig({ flags: { "debug.grant": "no" } }, previous)!;
		expect(one.config.flags["debug.grant"]).toBe(false);
	});
	it("keeps the highest ticket when a user is listed twice", () => {
		const parsed = parseLiveConfig({ unfreeze: [{ userId: 5, ticket: 9 }, { userId: 5, ticket: 3 }] })!;
		expect(parsed.config.unfreeze.get(5)).toBe(9);
	});
	it("reads at most MAX_UNFREEZE_ENTRIES entries", () => {
		const list = new Array<{ userId: number; ticket: number }>();
		for (let i = 1; i <= MAX_UNFREEZE_ENTRIES + 10; i++) list.push({ userId: i, ticket: 1 });
		const parsed = parseLiveConfig({ unfreeze: list })!;
		expect(parsed.config.unfreeze.size()).toBe(MAX_UNFREEZE_ENTRIES);
		expect(parsed.config.unfreeze.get(MAX_UNFREEZE_ENTRIES + 1)).toBe(undefined);
	});
});

describe("flag override", (it) => {
	it("uses the content default with no override", () => {
		expect(flagValue(defaultConfig(), "debug.grant")).toBe(FLAG_DEFAULTS["debug.grant"]);
	});
	it("an override wins over the default (a kill switch turns a default-on flag off)", () => {
		const config = parseLiveConfig({ flags: { "debug.grant": !FLAG_DEFAULTS["debug.grant"] } })!.config;
		expect(flagValue(config, "debug.grant")).toBe(!FLAG_DEFAULTS["debug.grant"]);
		expect(flagValue(config, "debug.resetme")).toBe(FLAG_DEFAULTS["debug.resetme"]);
	});
});

describe("live config refresh and bump", (it) => {
	it("reads at start, then every REFRESH_SECONDS", () => {
		const clock = new FakeClock(T0);
		const state = new LiveConfigState(clock);
		expect(state.due()).toBe(true);
		state.apply(value({ flags: { "debug.grant": false } }));
		expect(state.loaded()).toBe(true);
		expect(flagValue(state.config(), "debug.grant")).toBe(false);
		clock.advance(REFRESH_SECONDS - 1);
		expect(state.due()).toBe(false);
		clock.advance(1);
		expect(state.due()).toBe(true);
	});
	it("an override set in the store is followed within 5 minutes", () => {
		const clock = new FakeClock(T0);
		const state = new LiveConfigState(clock);
		let stored: unknown = { flags: {} };
		state.poll(() => value(stored));
		stored = { flags: { "debug.resetme": false } };
		let followedAfter = -1;
		for (let s = 1; s <= 300; s++) {
			clock.advance(1);
			state.poll(() => value(stored));
			if (flagValue(state.config(), "debug.resetme") === false) {
				followedAfter = s;
				break;
			}
		}
		expect(followedAfter > 0 && followedAfter <= 300).toBe(true);
	});
	it("a bump reads again after the minimum gap, and a burst shares one read", () => {
		const clock = new FakeClock(T0);
		const state = new LiveConfigState(clock);
		let reads = 0;
		const read = (): ReadOutcome => {
			reads += 1;
			return value({});
		};
		state.poll(read);
		clock.advance(2);
		state.requestBump();
		state.requestBump();
		expect(state.poll(read)).toBe(undefined);
		clock.advance(BUMP_MIN_GAP_SECONDS - 2);
		state.requestBump();
		expect(state.poll(read) !== undefined).toBe(true);
		expect(state.poll(read)).toBe(undefined);
		expect(reads).toBe(2);
	});
	it("a missing entry applies the defaults", () => {
		const clock = new FakeClock(T0);
		const state = new LiveConfigState(clock);
		state.apply(value({ flags: { "debug.grant": false }, minContentVersion: 4 }));
		clock.advance(REFRESH_SECONDS);
		const result = state.poll(() => ({ kind: "absent" }))!;
		expect(result.kind).toBe("applied");
		expect(state.config().minContentVersion).toBe(0);
		expect(flagValue(state.config(), "debug.grant")).toBe(FLAG_DEFAULTS["debug.grant"]);
	});
	it("a read error keeps the last good config and retries sooner", () => {
		const clock = new FakeClock(T0);
		const state = new LiveConfigState(clock);
		state.apply(value({ flags: { "debug.grant": false }, minContentVersion: 2 }));
		clock.advance(REFRESH_SECONDS);
		const result = state.poll(() => ({ kind: "error", message: "throttled" }))!;
		expect(result.kind).toBe("kept");
		expect(flagValue(state.config(), "debug.grant")).toBe(false);
		expect(state.config().minContentVersion).toBe(2);
		clock.advance(RETRY_SECONDS - 1);
		expect(state.due()).toBe(false);
		clock.advance(1);
		expect(state.due()).toBe(true);
	});
	it("a damaged flags field keeps a kill switch off", () => {
		const clock = new FakeClock(T0);
		const state = new LiveConfigState(clock);
		state.apply(value({ flags: { "debug.grant": false } }));
		const result = state.apply(value({ flags: "broken", rev: 9 }));
		expect(result.kind).toBe("applied");
		expect(flagValue(state.config(), "debug.grant")).toBe(false);
		expect(state.config().rev).toBe(9);
	});
	it("a bump that arrives while a read is in flight asks for one more read", () => {
		const clock = new FakeClock(T0);
		const state = new LiveConfigState(clock);
		let stored: unknown = { flags: {} };
		// The read yields in the game; the operator's write and bump land during it.
		state.poll(() => {
			const answer = value(stored);
			stored = { flags: { "debug.grant": false } };
			state.requestBump();
			return answer;
		});
		expect(flagValue(state.config(), "debug.grant")).toBe(FLAG_DEFAULTS["debug.grant"]);
		clock.advance(BUMP_MIN_GAP_SECONDS);
		expect(state.due()).toBe(true);
		state.poll(() => value(stored));
		expect(flagValue(state.config(), "debug.grant")).toBe(false);
	});
	it("a value that is not a table keeps the last good config", () => {
		const clock = new FakeClock(T0);
		const state = new LiveConfigState(clock);
		state.apply(value({ flags: { "debug.grant": false } }));
		const result = state.apply(value("garbage"));
		expect(result.kind).toBe("kept");
		expect(flagValue(state.config(), "debug.grant")).toBe(false);
	});
	it("runs on the content defaults while the store has never answered", () => {
		const clock = new FakeClock(T0);
		const state = new LiveConfigState(clock);
		state.apply({ kind: "error", message: "DataStore unavailable" });
		expect(state.loaded()).toBe(false);
		expect(flagValue(state.config(), "debug.grant")).toBe(FLAG_DEFAULTS["debug.grant"]);
		expect(state.config().minContentVersion).toBe(0);
	});
});

describe("self-retire timing", (it) => {
	it("does nothing while minContentVersion is at or below this build", () => {
		const retire = new RetireTimer(3);
		expect(retire.onConfig(3, T0)).toBe(undefined);
		expect(retire.phase()).toBe("running");
		expect(retire.refusesJoins()).toBe(false);
	});
	it("warns for RETIRE_WARN_SECONDS, then kicks exactly once", () => {
		const retire = new RetireTimer(1);
		expect(retire.onConfig(2, T0)).toBe("started");
		expect(retire.kickAt()).toBe(T0 + RETIRE_WARN_SECONDS);
		expect(retire.refusesJoins()).toBe(false);
		expect(retire.tick(T0 + RETIRE_WARN_SECONDS - 0.5)).toBe(false);
		expect(retire.phase()).toBe("warning");
		expect(retire.tick(T0 + RETIRE_WARN_SECONDS)).toBe(true);
		expect(retire.phase()).toBe("retired");
		expect(retire.refusesJoins()).toBe(true);
		expect(retire.tick(T0 + RETIRE_WARN_SECONDS + 5)).toBe(false);
		expect(retire.kickAt()).toBe(undefined);
	});
	it("a repeated config does not restart the warning", () => {
		const retire = new RetireTimer(1);
		retire.onConfig(2, T0);
		expect(retire.onConfig(2, T0 + 60)).toBe(undefined);
		expect(retire.kickAt()).toBe(T0 + RETIRE_WARN_SECONDS);
	});
	it("lowering the minimum during the warning cancels it", () => {
		const retire = new RetireTimer(1);
		retire.onConfig(2, T0);
		expect(retire.onConfig(1, T0 + 30)).toBe("cancelled");
		expect(retire.phase()).toBe("running");
		expect(retire.tick(T0 + RETIRE_WARN_SECONDS)).toBe(false);
	});
	it("stays retired after the kick even if the minimum drops", () => {
		const retire = new RetireTimer(1);
		retire.onConfig(2, T0);
		retire.tick(T0 + RETIRE_WARN_SECONDS);
		expect(retire.onConfig(0, T0 + 200)).toBe(undefined);
		expect(retire.phase()).toBe("retired");
		expect(retire.refusesJoins()).toBe(true);
	});
	it("a failed read neither starts nor cancels a retire (the kept config is unchanged)", () => {
		const clock = new FakeClock(T0);
		const state = new LiveConfigState(clock);
		const retire = new RetireTimer(1);
		const r1 = state.apply(value({ minContentVersion: 2 }));
		retire.onConfig(r1.config.minContentVersion, clock.now());
		clock.advance(REFRESH_SECONDS);
		const r2 = state.poll(() => ({ kind: "error", message: "down" }))!;
		expect(r2.kind).toBe("kept");
		expect(retire.onConfig(r2.config.minContentVersion, clock.now())).toBe(undefined);
		expect(retire.phase()).toBe("warning");
	});
	it("a wrong-typed minContentVersion does not cancel a running retire", () => {
		const clock = new FakeClock(T0);
		const state = new LiveConfigState(clock);
		const retire = new RetireTimer(1);
		retire.onConfig(state.apply(value({ minContentVersion: 2 })).config.minContentVersion, clock.now());
		clock.advance(10);
		const r2 = state.apply(value({ minContentVersion: "2" }));
		expect(r2.kind).toBe("applied");
		expect(retire.onConfig(r2.config.minContentVersion, clock.now())).toBe(undefined);
		expect(retire.phase()).toBe("warning");
	});
	it("formats the countdown", () => {
		expect(formatCountdown(120)).toBe("2:00");
		expect(formatCountdown(65)).toBe("1:05");
		expect(formatCountdown(0.2)).toBe("0:01");
		expect(formatCountdown(-3)).toBe("0:00");
	});
});

function frozenSession(userId: number) {
	const s = new ProfileStoreFake<ProfileV1>("Profiles_v1", newProfile());
	const p = s.StartSessionAsync(`P_${userId}`)!;
	const opened = openProfile(p, userId, { ids: new CountingIds("n"), nowUnix: () => T0 });
	if (!opened.ok) error("did not open");
	mintScrap(p.Data, "tow_income", 100);
	p.Save();
	p.Data.scrap += 1_000_000;
	p.Save();
	return { s, p, session: opened.session };
}

describe("unfreeze list", (it) => {
	it("unfreeze clears frozenReason and the next save stays unfrozen", () => {
		const { s, p, session } = frozenSession(77);
		expect(p.Data.frozenReason).toBe(FREEZE_REASON);
		const config = parseLiveConfig({ unfreeze: [{ userId: 77, ticket: T0 }] })!.config;
		const ticket = unfreezeTicketFor(config, 77, session.frozen(), p.Data.unfreezeTicket, T0);
		expect(ticket).toBe(T0);
		expect(session.unfreeze(ticket!)).toBe(true);
		expect(session.frozen()).toBe(false);
		expect(p.Data.frozenReason).toBe(undefined);
		p.Save();
		expect(s.saved("P_77")!.frozenReason).toBe(undefined);
		expect(s.saved("P_77")!.unfreezeTicket).toBe(T0);
		expect(s.saved("P_77")!.scrap).toBe(100);
	});
	it("the last good copy is unfrozen too, so a new freeze is a fresh one", () => {
		const { p, session } = frozenSession(78);
		session.unfreeze(T0);
		expect(session.lastGoodCopy().frozenReason).toBe(undefined);
		p.Data.scrap += 2_000_000;
		p.Save();
		expect(session.frozen()).toBe(true);
		expect(p.Data.scrap).toBe(100);
	});
	it("a ticket unfreezes a profile once; a later freeze needs a newer ticket", () => {
		const { p, session } = frozenSession(79);
		const config = parseLiveConfig({ unfreeze: [{ userId: 79, ticket: T0 }] })!.config;
		session.unfreeze(unfreezeTicketFor(config, 79, session.frozen(), p.Data.unfreezeTicket, T0)!);
		p.Data.scrap += 2_000_000;
		p.Save();
		expect(session.frozen()).toBe(true);
		expect(unfreezeTicketFor(config, 79, session.frozen(), p.Data.unfreezeTicket, T0)).toBe(undefined);
		const newer = parseLiveConfig({ unfreeze: [{ userId: 79, ticket: T0 + 1 }] })!.config;
		expect(unfreezeTicketFor(newer, 79, session.frozen(), p.Data.unfreezeTicket, T0)).toBe(T0 + 1);
	});
	it("ignores a ticket older than the maximum age, or too far ahead", () => {
		const old = T0 - UNFREEZE_TICKET_MAX_AGE_SECONDS - 1;
		const ahead = T0 + UNFREEZE_TICKET_MAX_AHEAD_SECONDS + 1;
		const config = parseLiveConfig({
			unfreeze: [
				{ userId: 90, ticket: old },
				{ userId: 91, ticket: ahead },
				{ userId: 92, ticket: T0 - UNFREEZE_TICKET_MAX_AGE_SECONDS },
			],
		})!.config;
		expect(unfreezeTicketFor(config, 90, true, undefined, T0)).toBe(undefined);
		expect(unfreezeTicketFor(config, 91, true, undefined, T0)).toBe(undefined);
		expect(unfreezeTicketFor(config, 92, true, undefined, T0)).toBe(T0 - UNFREEZE_TICKET_MAX_AGE_SECONDS);
	});
	it("does nothing for a profile that is not frozen or not listed", () => {
		const config = parseLiveConfig({ unfreeze: [{ userId: 80, ticket: T0 }] })!.config;
		expect(unfreezeTicketFor(config, 80, false, undefined, T0)).toBe(undefined);
		expect(unfreezeTicketFor(config, 81, true, undefined, T0)).toBe(undefined);
		const { session } = frozenSession(82);
		expect(session.unfreeze(T0)).toBe(true);
		expect(session.unfreeze(T0 + 1)).toBe(false);
	});
});
