// The profile session: opens a loaded ProfileStore profile and guards it while it is held.
// It works over ProfileLike, the few ProfileStore members it uses, so Lune specs drive it with
// ProfileStoreFake and the smoke test with ProfileStore's own Mock store.
// Pure: no Roblox services.
//
// Open (in this order, PLAN 2.2):
//   1. Refuse a save whose schema is newer than this build, before anything touches it.
//   2. Run migrations, then Reconcile (fills defaults for fields added since the save), then
//      settle the first-time guide's step (shared/tutorial/steps normalizeTutorialStep).
//   3. AddUserId, new session nonce, then the first ledger audit; the result is the first
//      "last good" copy. A save that fails it badly is frozen with its gap booked once into the
//      ledger (checkAtOpen), so it is not rolled back on every later save.
// On every save (OnSave), the ledger is audited:
//   - ok: the data becomes the new last good copy;
//   - small (first time this session): the gap goes into ledger.drift and is reported;
//   - freeze: the last good copy is put back into Data, frozenReason is set, and the economy
//     remotes refuse this player until the owner unfreezes the profile through the live config
//     unfreeze list (unfreeze below).
import { Audit, Response, audit, recordDrift, respond } from "@haulbeam/ledger";
import { IdSource } from "shared/ids";
import { normalizeTutorialStep } from "shared/tutorial/steps";
import { MIGRATIONS, Migration, migrateProfile } from "./migrate";
import { LATEST_SCHEMA, ProfileV1, botCount, deepCopy } from "./schema";

export interface SignalLike {
	Connect(callback: () => void): unknown;
}

/** The ProfileStore profile members the session uses. */
export interface ProfileLike<T> {
	Data: T;
	IsActive(): boolean;
	AddUserId(userId: number): void;
	Reconcile(): void;
	EndSession(): void;
	readonly OnSave: SignalLike;
}

export interface SessionDeps {
	readonly ids: IdSource;
	/** Unix seconds. */
	readonly nowUnix: () => number;
	/** Called when an audit fails, with the response taken. */
	readonly onViolation?: (response: Exclude<Response, "ok">, result: Audit) => void;
	readonly latest?: number;
	readonly migrations?: ReadonlyMap<number, Migration>;
}

export type OpenResult =
	| {
			readonly ok: true;
			readonly session: ProfileSession;
			/** lastSeen as it was saved, before this session touched it (for offline income). */
			readonly lastSeenBefore: number;
	  }
	| { readonly ok: false; readonly reason: "future_schema" | "corrupt"; readonly detail: string };

export const FREEZE_REASON = "ledger";

export class ProfileSession {
	private lastGood: ProfileV1;
	private hadSmall = false;

	constructor(
		readonly profile: ProfileLike<ProfileV1>,
		private readonly deps: SessionDeps,
	) {
		this.lastGood = deepCopy(profile.Data);
	}

	/** The live data. Always read it through here: a freeze replaces the table. */
	data(): ProfileV1 {
		return this.profile.Data;
	}

	frozen(): boolean {
		return this.profile.Data.frozenReason !== undefined;
	}

	/** The last data that passed the audit (a copy). */
	lastGoodCopy(): ProfileV1 {
		return deepCopy(this.lastGood);
	}

	/**
	 * Runs the ledger audit and takes its response. Connected to OnSave, so it runs before
	 * every save; the server may also call it after a large change.
	 */
	check(): Response {
		const data = this.profile.Data;
		data.lastSeen = this.deps.nowUnix();
		const result = audit(data, botCount(data));
		const response = respond(result, data.scrap, this.hadSmall);
		if (response === "ok") {
			this.lastGood = deepCopy(data);
			return response;
		}
		if (response === "small") {
			this.hadSmall = true;
			recordDrift(data, result.scrapDelta);
			this.lastGood = deepCopy(data);
		} else {
			const restored = deepCopy(this.lastGood);
			restored.frozenReason = FREEZE_REASON;
			restored.lastSeen = data.lastSeen;
			this.profile.Data = restored;
			this.lastGood = deepCopy(restored);
		}
		this.deps.onViolation?.(response, result);
		return response;
	}

	/**
	 * The first audit, run once at open. A save that is already broken when it loads (an outside
	 * edit, a migration bug) has no good copy to go back to: restoring it would only restore the
	 * same broken data, so every later save would fail and roll the player back. Instead the gap
	 * is booked once into the ledger (Scrap into drift; bots into botsIn or botsOut), the profile
	 * is frozen, and that frozen copy becomes the last good one. Later audits then pass, and a
	 * new gap still freezes as usual. A gap small enough for "small" takes the normal path.
	 */
	checkAtOpen(): Response {
		const data = this.profile.Data;
		data.lastSeen = this.deps.nowUnix();
		const result = audit(data, botCount(data));
		if (respond(result, data.scrap, this.hadSmall) !== "freeze") return this.check();
		recordDrift(data, result.scrapDelta);
		if (result.botDelta > 0) data.ledger.botsIn += result.botDelta;
		else if (result.botDelta < 0) data.ledger.botsOut -= result.botDelta;
		data.frozenReason = FREEZE_REASON;
		this.lastGood = deepCopy(data);
		this.deps.onViolation?.("freeze", result);
		return "freeze";
	}

	/**
	 * Lifts a freeze (the operator's live-config unfreeze list). Clears frozenReason and records the
	 * ticket in the live data and in the last good copy, so a later restore does not bring the
	 * freeze back and the same ticket never unfreezes this profile twice. Nothing else changes:
	 * the data a freeze restored stays as it is, and the next save is audited as usual.
	 * Returns false (and does nothing) when the profile is not frozen.
	 */
	unfreeze(ticket: number): boolean {
		const data = this.profile.Data;
		if (data.frozenReason === undefined) return false;
		data.frozenReason = undefined;
		data.unfreezeTicket = ticket;
		this.lastGood.frozenReason = undefined;
		this.lastGood.unfreezeTicket = ticket;
		return true;
	}

	/**
	 * Replaces the data with a fresh profile (the debug /resetme command), keeping the session.
	 * The new data is consistent, so it is also the new last good copy.
	 */
	replaceData(fresh: ProfileV1): void {
		fresh.sessionNonce = this.deps.ids.next();
		fresh.lastSeen = this.deps.nowUnix();
		this.profile.Data = fresh;
		this.lastGood = deepCopy(fresh);
		this.hadSmall = false;
	}
}

/** Opens a freshly loaded profile. On failure the caller ends the session and kicks. */
export function openProfile(profile: ProfileLike<ProfileV1>, userId: number, deps: SessionDeps): OpenResult {
	const latest = deps.latest ?? LATEST_SCHEMA;
	const migrated = migrateProfile(profile.Data, latest, deps.migrations ?? MIGRATIONS);
	if (migrated.kind === "future") {
		return { ok: false, reason: "future_schema", detail: `schema ${migrated.schema} > ${latest}` };
	}
	if (migrated.kind === "corrupt") {
		return { ok: false, reason: "corrupt", detail: migrated.reason };
	}
	if (migrated.steps > 0) profile.Data = migrated.data as unknown as ProfileV1;
	profile.Reconcile();
	// The first-time guide's step (no schema bump: Reconcile filled the default for older saves,
	// and a returning player with bots skips the guide).
	profile.Data.tutorialStep = normalizeTutorialStep(profile.Data.tutorialStep, botCount(profile.Data));
	// Docked tows (slice 8): saves from before the counter get 0 from Reconcile; every bot so far
	// came from a docked tow, so the bots minted are the tows docked.
	profile.Data.towsDocked = math.max(profile.Data.towsDocked ?? 0, profile.Data.ledger?.botsMinted ?? 0);
	// The guide's saved first-upgrade price: a value that is not a whole number of at least 1 is
	// dropped, and the guide takes it again from the Scrap held (Tutorial upkeep).
	const price = profile.Data.tutorialUpgradePrice;
	if (price !== undefined && !(typeIs(price, "number") && price >= 1 && price % 1 === 0)) {
		profile.Data.tutorialUpgradePrice = undefined;
	}
	profile.AddUserId(userId);
	profile.Data.sessionNonce = deps.ids.next();
	const lastSeenBefore = profile.Data.lastSeen;
	const session = new ProfileSession(profile, deps);
	// The first audit: a save that is already broken is handled before the player gets control.
	session.checkAtOpen();
	profile.OnSave.Connect(() => session.check());
	return { ok: true, session, lastSeenBefore };
}
