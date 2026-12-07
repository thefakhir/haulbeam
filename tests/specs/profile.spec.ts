// The profile wrapper over ProfileStoreFake: load, migrate, forward-schema refusal, AddUserId,
// session nonce, the ledger audit on every save (small -> drift, large -> restore and freeze) and
// the debug reset. Also the fakes' own upstream semantics.
// Run: scripts/test-file.sh tests/specs/profile.spec.ts
import { mintScrap } from "@haulbeam/ledger";
import { PLACEHOLDER_ROLLS } from "shared/content/generatedCollection";
import { CountingIds } from "shared/ids";
import { placeholderBot, rebootBot } from "shared/fleet/fleet";
import { Migration, isFutureSchema, migrateProfile } from "shared/profile/migrate";
import { LATEST_SCHEMA, ProfileV1, deepCopy, newProfile } from "shared/profile/schema";
import { FREEZE_REASON, SessionDeps, openProfile } from "shared/profile/session";
import { backfill } from "shared/registry/book";
import { DataStoreFake } from "./fakes/dataStoreFake";
import { ProfileStoreFake } from "./fakes/profileStoreFake";
import { describe, expect } from "./harness";
import { PROFILE_V1_FIXTURE } from "./fixtures/profileV1";

const NOW = 1_800_000_000;
const CAPS = { padCount: 6, storageCap: 300 };

function deps(violations?: Array<string>): SessionDeps {
	return {
		ids: new CountingIds("n"),
		nowUnix: () => NOW,
		onViolation: (response) => violations?.push(response),
	};
}

function store(): ProfileStoreFake<ProfileV1> {
	return new ProfileStoreFake<ProfileV1>("Profiles_v1", newProfile());
}

describe("profile load", (it) => {
	it("starts a new profile with an empty Registry and no cosmetics (slice 7)", () => {
		const p = newProfile();
		expect(next(p.registry)[0] === undefined).toBe(true);
		expect(p.cosmetics.owned.size()).toBe(0);
		expect(p.cosmetics.equipped.beam === undefined && p.cosmetics.equipped.banner === undefined).toBe(true);
	});
	it("starts a new profile with no zones and no Relay Pads (slice 5)", () => {
		const p = newProfile();
		expect(p.zones.size()).toBe(0);
		expect(p.relays.size()).toBe(0);
	});
	it("opens a new profile from the template, adds the user id and a nonce", () => {
		const s = store();
		const p = s.StartSessionAsync("P_1")!;
		const opened = openProfile(p, 1, deps());
		expect(opened.ok).toBe(true);
		expect(p.UserIds.includes(1)).toBe(true);
		expect(p.Data.sessionNonce).toBe("n1");
		expect(p.Data.schema).toBe(LATEST_SCHEMA);
		expect(opened.ok && opened.lastSeenBefore).toBe(0);
	});
	it("loads the frozen v1 fixture unchanged and passes the audit", () => {
		const s = store();
		s.seed("P_2", deepCopy(PROFILE_V1_FIXTURE));
		const p = s.StartSessionAsync("P_2")!;
		const opened = openProfile(p, 2, deps());
		expect(opened.ok).toBe(true);
		expect(p.Data.scrap).toBe(PROFILE_V1_FIXTURE.scrap);
		expect(p.Data.docked.size()).toBe(2);
		expect(opened.ok && opened.session.frozen()).toBe(false);
		expect(opened.ok && opened.lastSeenBefore).toBe(PROFILE_V1_FIXTURE.lastSeen);
		// Slice 3: the slice-2 save has no upgrades; Reconcile fills every one in at level 0.
		expect(p.Data.upgrades.tow_speed).toBe(0);
		expect(p.Data.upgrades.pad_slots).toBe(0);
		// Slice 5: the older save has no zone lists; Reconcile fills both in empty.
		expect(p.Data.zones !== undefined && p.Data.zones.size() === 0).toBe(true);
		expect(p.Data.relays !== undefined && p.Data.relays.size() === 0).toBe(true);
		expect(p.Data.beamPower).toBe(PROFILE_V1_FIXTURE.beamPower);
		// Slice 7: no Registry or cosmetics yet; Reconcile fills them in empty, and the server
		// backfills the Registry from the two saved bots (one model).
		expect(p.Data.registry !== undefined && next(p.Data.registry)[0] === undefined).toBe(true);
		expect(p.Data.cosmetics !== undefined && p.Data.cosmetics.owned.size() === 0).toBe(true);
		expect(backfill(p.Data.registry, p.Data.bots)).toBe(1);
		expect(p.Data.registry.scuttler_rustback !== undefined).toBe(true);
		// The first-time guide: the older save has bots, so the returning player skips it.
		expect(p.Data.tutorialStep).toBe("done");
		// Slice 13: the older save's settings have no feed opt-out; Reconcile fills it in off,
		// next to the saved Lite setting (a nested default).
		expect(p.Data.settings.feedOptOut).toBe(false);
		expect(p.Data.settings.lite as string).toBe(PROFILE_V1_FIXTURE.settings.lite);
	});
	it("seeds the docked-tow count of an older save from the bots minted (slice 8)", () => {
		const s = store();
		s.seed("P_32", deepCopy(PROFILE_V1_FIXTURE) as unknown as Record<string, unknown>);
		const p = s.StartSessionAsync("P_32")!;
		expect(openProfile(p, 32, deps()).ok).toBe(true);
		expect(p.Data.towsDocked).toBe(PROFILE_V1_FIXTURE.ledger.botsMinted);
		expect(p.Data.towsDocked > 0).toBe(true);
	});
	it("never lowers a docked-tow count already saved", () => {
		const s = store();
		const old = deepCopy(PROFILE_V1_FIXTURE) as unknown as Record<string, unknown>;
		old.towsDocked = 40;
		s.seed("P_33", old);
		const p = s.StartSessionAsync("P_33")!;
		expect(openProfile(p, 33, deps()).ok).toBe(true);
		expect(p.Data.towsDocked).toBe(40);
	});
	it("keeps a saved guide price and drops a malformed one", () => {
		const cases: Array<[unknown, number | undefined]> = [
			[11, 11],
			[0, undefined],
			[2.5, undefined],
			["11", undefined],
			[0 / 0, undefined],
		];
		let n = 0;
		for (const [saved, kept] of cases) {
			n += 1;
			const s = store();
			const old = deepCopy(PROFILE_V1_FIXTURE) as unknown as Record<string, unknown>;
			old.tutorialUpgradePrice = saved;
			s.seed(`P_34_${n}`, old);
			const p = s.StartSessionAsync(`P_34_${n}`)!;
			expect(openProfile(p, 340 + n, deps()).ok).toBe(true);
			expect(p.Data.tutorialUpgradePrice).toBe(kept);
		}
	});
	it("starts the first-time guide for an older save with no bots yet", () => {
		const s = store();
		const old = deepCopy(PROFILE_V1_FIXTURE) as unknown as Record<string, unknown>;
		old.bots = {};
		old.docked = [];
		s.seed("P_31", old);
		const p = s.StartSessionAsync("P_31")!;
		expect(openProfile(p, 31, deps()).ok).toBe(true);
		expect(p.Data.tutorialStep).toBe("grab");
	});
	it("fills fields missing from an older save with Reconcile", () => {
		const s = store();
		const old = deepCopy(PROFILE_V1_FIXTURE) as unknown as Record<string, unknown>;
		old.settings = undefined;
		old.offlinePending = undefined;
		s.seed("P_3", old);
		const p = s.StartSessionAsync("P_3")!;
		expect(openProfile(p, 3, deps()).ok).toBe(true);
		expect(p.Data.settings.lite).toBe("auto");
		expect(p.Data.offlinePending).toBe(0);
	});
	it("refuses a save with schema > LATEST and leaves it untouched", () => {
		const s = store();
		const future = { schema: LATEST_SCHEMA + 1, scrap: 5, newThing: { a: 1 } };
		s.seed("P_4", future, [4]);
		const p = s.StartSessionAsync("P_4")!;
		const opened = openProfile(p, 99, deps());
		expect(opened.ok).toBe(false);
		expect(!opened.ok && opened.reason).toBe("future_schema");
		// Not reconciled, no user id added, nothing written.
		const data = p.Data as unknown as Record<string, unknown>;
		expect(data.ledger).toBe(undefined);
		expect(p.UserIds.includes(99)).toBe(false);
		p.EndSession();
		const saved = s.saved("P_4") as unknown as Record<string, unknown>;
		expect(saved.schema).toBe(LATEST_SCHEMA + 1);
		expect(saved.scrap).toBe(5);
		expect(saved.ledger).toBe(undefined);
		expect(isFutureSchema(saved)).toBe(true);
	});
	it("refuses a save with no schema as corrupt", () => {
		const s = store();
		s.seed("P_5", { scrap: 1 });
		const opened = openProfile(s.StartSessionAsync("P_5")!, 5, deps());
		expect(!opened.ok && opened.reason).toBe("corrupt");
	});
});

describe("profile migrations", (it) => {
	const toTwo: Migration = (d) => {
		d.schema = 2;
		d.renamed = d.scrap;
		return d;
	};
	const toThree: Migration = (d) => {
		d.schema = 3;
		return d;
	};
	const steps = new Map<number, Migration>([
		[1, toTwo],
		[2, toThree],
	]);
	it("runs each step in order", () => {
		const r = migrateProfile({ schema: 1, scrap: 9 }, 3, steps);
		expect(r.kind).toBe("ok");
		expect(r.kind === "ok" && r.steps).toBe(2);
		expect(r.kind === "ok" && r.data.renamed).toBe(9);
		expect(r.kind === "ok" && r.data.schema).toBe(3);
	});
	it("does nothing at the latest schema", () => {
		const r = migrateProfile({ schema: 3 }, 3, steps);
		expect(r.kind === "ok" && r.steps).toBe(0);
	});
	it("refuses a gap in the table and a step that forgets the schema", () => {
		expect(migrateProfile({ schema: 1 }, 4, steps).kind).toBe("corrupt");
		const bad = new Map<number, Migration>([[1, (d) => d]]);
		expect(migrateProfile({ schema: 1 }, 2, bad).kind).toBe("corrupt");
	});
	it("opens an old save through the wrapper with a migration table", () => {
		const s = store();
		s.seed("P_6", { ...deepCopy(PROFILE_V1_FIXTURE) });
		const p = s.StartSessionAsync("P_6")!;
		const steps = new Map<number, Migration>([
			[
				1,
				(d) => {
					d.schema = 2;
					return d;
				},
			],
		]);
		const opened = openProfile(p, 6, { ...deps(), latest: 2, migrations: steps });
		expect(opened.ok).toBe(true);
		expect(p.Data.schema).toBe(2);
	});
});

describe("profile audit on save", (it) => {
	it("passes legit ledger changes and saves them", () => {
		const s = store();
		const p = s.StartSessionAsync("P_10")!;
		const opened = openProfile(p, 10, deps());
		if (!opened.ok) error("did not open");
		mintScrap(p.Data, "tow_income", 500);
		rebootBot(p.Data, placeholderBot(PLACEHOLDER_ROLLS), new CountingIds("b"), CAPS);
		p.Save();
		expect(s.saved("P_10")!.scrap).toBe(500);
		expect(s.saved("P_10")!.lastSeen).toBe(NOW);
		expect(opened.session.frozen()).toBe(false);
	});
	it("records a small first gap in drift and does not freeze", () => {
		const s = store();
		const p = s.StartSessionAsync("P_11")!;
		const seen = new Array<string>();
		const opened = openProfile(p, 11, deps(seen));
		if (!opened.ok) error("did not open");
		p.Data.scrap += 40;
		p.Save();
		expect(seen[0]).toBe("small");
		expect(p.Data.ledger.drift).toBe(40);
		expect(opened.session.frozen()).toBe(false);
		expect(s.saved("P_11")!.scrap).toBe(40);
	});
	it("restores the last good copy and freezes on a large gap", () => {
		const s = store();
		const p = s.StartSessionAsync("P_12")!;
		const seen = new Array<string>();
		const opened = openProfile(p, 12, deps(seen));
		if (!opened.ok) error("did not open");
		mintScrap(p.Data, "tow_income", 100);
		p.Save();
		p.Data.scrap += 1_000_000;
		p.Save();
		expect(seen[0]).toBe("freeze");
		expect(opened.session.frozen()).toBe(true);
		expect(p.Data.frozenReason).toBe(FREEZE_REASON);
		expect(s.saved("P_12")!.scrap).toBe(100);
	});
	it("freezes a second small gap in one session", () => {
		const s = store();
		const p = s.StartSessionAsync("P_13")!;
		const seen = new Array<string>();
		const opened = openProfile(p, 13, deps(seen));
		if (!opened.ok) error("did not open");
		p.Data.scrap += 5;
		p.Save();
		p.Data.scrap += 5;
		p.Save();
		expect(seen.size()).toBe(2);
		expect(seen[1]).toBe("freeze");
		expect(p.Data.scrap).toBe(5);
	});
	it("freezes on any bot-count gap (a bot added without the ledger)", () => {
		const s = store();
		const p = s.StartSessionAsync("P_14")!;
		const opened = openProfile(p, 14, deps());
		if (!opened.ok) error("did not open");
		p.Data.bots.dupe = placeholderBot(PLACEHOLDER_ROLLS);
		p.Save();
		expect(opened.session.frozen()).toBe(true);
		expect(p.Data.bots.dupe === undefined).toBe(true);
	});
	it("a save broken at load is frozen once and not rolled back on every later save", () => {
		const s = store();
		const broken = deepCopy(PROFILE_V1_FIXTURE);
		broken.scrap += 5_000_000; // Scrap the ledger never minted (an outside edit)
		broken.bots.extra = placeholderBot(PLACEHOLDER_ROLLS); // and a bot it never minted
		s.seed("P_16", broken);
		const p = s.StartSessionAsync("P_16")!;
		const seen = new Array<string>();
		const opened = openProfile(p, 16, deps(seen));
		if (!opened.ok) error("did not open");
		expect(seen.size()).toBe(1);
		expect(seen[0]).toBe("freeze");
		expect(opened.session.frozen()).toBe(true);
		expect(p.Data.scrap).toBe(broken.scrap);
		// Progress after the load is kept: the next saves pass the audit and nothing is restored.
		p.Data.beamPower += 7;
		p.Data.settings.lite = "on";
		p.Save();
		p.Save();
		expect(seen.size()).toBe(1);
		expect(s.saved("P_16")!.beamPower).toBe(broken.beamPower + 7);
		expect(s.saved("P_16")!.settings.lite).toBe("on");
		expect(s.saved("P_16")!.frozenReason).toBe(FREEZE_REASON);
	});
	it("a save broken at load still freezes again on a new gap", () => {
		const s = store();
		const broken = deepCopy(PROFILE_V1_FIXTURE);
		broken.scrap += 5_000_000;
		s.seed("P_17", broken);
		const p = s.StartSessionAsync("P_17")!;
		const seen = new Array<string>();
		const opened = openProfile(p, 17, deps(seen));
		if (!opened.ok) error("did not open");
		p.Data.beamPower += 3;
		p.Save();
		const before = p.Data.scrap;
		p.Data.scrap += 2_000_000;
		p.Save();
		expect(seen.size()).toBe(2);
		expect(seen[1]).toBe("freeze");
		expect(p.Data.scrap).toBe(before);
		expect(s.saved("P_17")!.scrap).toBe(before);
	});
	it("the debug reset gives a fresh, consistent profile that saves cleanly", () => {
		const s = store();
		const p = s.StartSessionAsync("P_15")!;
		const opened = openProfile(p, 15, deps());
		if (!opened.ok) error("did not open");
		mintScrap(p.Data, "debug_grant", 999);
		p.Data.tutorialStep = "done";
		opened.session.replaceData(newProfile());
		// /resetme starts the first-time guide over too.
		expect(p.Data.tutorialStep).toBe("grab");
		p.Save();
		expect(opened.session.frozen()).toBe(false);
		expect(s.saved("P_15")!.scrap).toBe(0);
		expect(p.Data.sessionNonce).toBe("n2");
	});
});

describe("profile store fake semantics", (it) => {
	it("locks a key until the session ends; Steal takes it and the old one ends", () => {
		const s = store();
		const a = s.StartSessionAsync("P_20")!;
		expect(s.StartSessionAsync("P_20")).toBe(undefined);
		let ended = false;
		let foreign: ProfileV1 | undefined;
		a.OnSessionEnd.Connect(() => {
			ended = true;
		});
		a.OnAfterSave.Connect((d) => {
			foreign = d;
		});
		a.Data.scrap = 1;
		const b = s.StartSessionAsync("P_20", { Steal: true })!;
		expect(ended).toBe(true);
		expect(a.IsActive()).toBe(false);
		expect(foreign !== undefined).toBe(true);
		// An inactive profile's Save does nothing.
		a.Save();
		expect(a.saves).toBe(0);
		b.EndSession();
		expect(s.StartSessionAsync("P_20") !== undefined).toBe(true);
	});
	it("DataStoreFake can fail, or write and then throw", () => {
		const ds = new DataStoreFake();
		ds.failNext = true;
		expect(pcall(() => ds.SetAsync("k", 1))[0]).toBe(false);
		expect(ds.peek("k")).toBe(undefined);
		ds.writeThenThrowNext = true;
		expect(pcall(() => ds.UpdateAsync("k", () => 2))[0]).toBe(false);
		expect(ds.peek("k")).toBe(2);
		expect(ds.UpdateAsync("k", (old) => (old as number) + 1)).toBe(3);
	});
});
