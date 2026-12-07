// The connections from the zone logic to systems other slices own, each a small interface with
// a default implementation that works today. INTEGRATION-slice5.md lists which real service
// replaces each default.
// Pure: no Roblox services, so Lune specs can use every default here.

import { FamilyId, ZoneId } from "shared/content/generatedZones";
import { SinkRequest, ZonePlayerState, normalizeRelayList, normalizeZoneList } from "./state";

// ---- Profile ------------------------------------------------------------------------------

/** Reads and writes the zone fields of a player's profile. */
export interface ZoneProfilePort {
	/** The player's state, or undefined if their profile is not loaded (refuse everything). */
	read(userId: number): ZonePlayerState | undefined;
	writeZones(userId: number, zones: ReadonlyArray<ZoneId>): void;
	writeRelays(userId: number, relays: ReadonlyArray<ZoneId>): void;
}

interface MutableZoneState {
	beamPower: number;
	scrap: number;
	zones: Array<ZoneId>;
	relays: Array<ZoneId>;
}

/**
 * Default profile port: plain tables in memory. Also backs the default ledger below, so specs
 * see Scrap move. Replaced by the ProfileStore wrapper (slice 2).
 */
export class InMemoryZoneProfiles implements ZoneProfilePort {
	private readonly players = new Map<number, MutableZoneState>();

	/** Sets up (or replaces) a player. Lists are normalized. */
	put(userId: number, state: ZonePlayerState): void {
		this.players.set(userId, {
			beamPower: state.beamPower,
			scrap: state.scrap,
			zones: normalizeZoneList(state.zones),
			relays: normalizeRelayList(state.relays),
		});
	}

	read(userId: number): ZonePlayerState | undefined {
		const s = this.players.get(userId);
		if (!s) return undefined;
		return { beamPower: s.beamPower, scrap: s.scrap, zones: [...s.zones], relays: [...s.relays] };
	}

	writeZones(userId: number, zones: ReadonlyArray<ZoneId>): void {
		const s = this.players.get(userId);
		if (s) s.zones = normalizeZoneList(zones);
	}

	writeRelays(userId: number, relays: ReadonlyArray<ZoneId>): void {
		const s = this.players.get(userId);
		if (s) s.relays = normalizeRelayList(relays);
	}

	/** For the default ledger: changes Scrap. */
	adjustScrap(userId: number, delta: number): boolean {
		const s = this.players.get(userId);
		if (!s) return false;
		s.scrap += delta;
		return true;
	}
}

// ---- Ledger -------------------------------------------------------------------------------

/** What the ledger did with a spend request. Only "spent" lets the caller go on. */
export type SpendResult = "spent" | "insufficient" | "frozen" | "no_profile";

/**
 * Burns Scrap through a named sink. Must not yield between its balance check and the burn, so
 * the caller's apply step runs in the same frame (the per-player economy mutex covers the rest).
 */
export interface ScrapSinkPort {
	spend(userId: number, request: SinkRequest): SpendResult;
}

/**
 * Default ledger: takes Scrap from InMemoryZoneProfiles and counts it per sink, so specs can
 * check every burn is named. Replaced by packages/ledger through the Ledger service (slice 2).
 */
export class InMemoryScrapLedger implements ScrapSinkPort {
	/** Scrap burned per sink, like the profile's ledger.burned. */
	readonly burned: { zone_fee: number; relay: number } = { zone_fee: 0, relay: 0 };
	/** Every request that was spent, in order. */
	readonly history = new Array<SinkRequest>();
	private readonly frozen = new Set<number>();

	constructor(private readonly profiles: InMemoryZoneProfiles) {}

	freeze(userId: number): void {
		this.frozen.add(userId);
	}

	spend(userId: number, request: SinkRequest): SpendResult {
		const state = this.profiles.read(userId);
		if (!state) return "no_profile";
		if (this.frozen.has(userId)) return "frozen";
		if (!(request.amount >= 0) || request.amount % 1 !== 0) return "insufficient";
		if (!(state.scrap >= request.amount)) return "insufficient";
		this.profiles.adjustScrap(userId, -request.amount);
		this.burned[request.sink] += request.amount;
		this.history.push(request);
		return "spent";
	}
}

// ---- Models -------------------------------------------------------------------------------

/** Turns a family and a roll in [0, 10000) into a model id. */
export interface ModelPicker {
	pick(family: FamilyId, roll: number): string;
}

/**
 * Default model picker: the family id itself, one placeholder model per family. Replaced by
 * the collection slice's model table (slice 4 for Scuttlers and Walkers, this slice's art for
 * the other three families).
 */
export const FAMILY_PLACEHOLDER_PICKER: ModelPicker = {
	pick(family) {
		return family;
	},
};

// ---- Analytics ----------------------------------------------------------------------------

/** The zone events: zone_unlock (progression) and the zone_fee and relay sinks (economy). */
export interface ZoneAnalyticsPort {
	zoneUnlocked(userId: number, zone: ZoneId): void;
	scrapSpent(userId: number, request: SinkRequest): void;
}

/** Default analytics: records events in memory (specs read them); nothing leaves the server. */
export class RecordingZoneAnalytics implements ZoneAnalyticsPort {
	readonly unlocks = new Array<ZoneId>();
	readonly spends = new Array<SinkRequest>();

	zoneUnlocked(_userId: number, zone: ZoneId): void {
		this.unlocks.push(zone);
	}

	scrapSpent(_userId: number, request: SinkRequest): void {
		this.spends.push(request);
	}
}

// ---- Client state -------------------------------------------------------------------------

/** What the client UI reads about its own player's zones, Beam Power and Scrap. */
export interface ZoneStateSource {
	current(): ZonePlayerState;
	/** Calls `listener` after every change; returns a function that stops it. */
	subscribe(listener: (state: ZonePlayerState) => void): () => void;
}

/**
 * Default client source: a fixed state set by hand (fresh player: start zone only, nothing
 * owned). Replaced by a source fed from the replicated profile (slice 2).
 */
export class StaticZoneStateSource implements ZoneStateSource {
	private state: ZonePlayerState;
	private readonly listeners = new Array<(state: ZonePlayerState) => void>();

	constructor(state?: ZonePlayerState) {
		this.state = state ?? { beamPower: 0, scrap: 0, zones: [], relays: [] };
	}

	current(): ZonePlayerState {
		return this.state;
	}

	set(state: ZonePlayerState): void {
		this.state = state;
		for (const listener of [...this.listeners]) listener(state);
	}

	subscribe(listener: (state: ZonePlayerState) => void): () => void {
		this.listeners.push(listener);
		return () => {
			const i = this.listeners.indexOf(listener);
			if (i >= 0) this.listeners.remove(i);
		};
	}
}
