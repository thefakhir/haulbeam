// Lives under shared/ only so Lune specs (which run from ReplicatedStorage) can load it;
// the client does not use it.
// The server's logical table of drifting wrecks: id, drift spec and who (if anyone) is towing
// it. No parts, no services; Spawn mirrors it into ReplicatedStorage for clients, which draw
// the same path with shared/tow/drift.

import { Rng, hash32, pickIndex, rollFromHash, toU32 } from "@haulbeam/rng";
import { Clock } from "shared/clock";
import { DriftSpec, sampleDrift } from "shared/tow/drift";
import { Vec3, add, vec } from "shared/tow/vec";
import { SpawnRules } from "./rules";

export interface WreckLook {
	readonly amplitude: number;
	readonly period: number;
}

/** A wreck type the table can spawn (slice 3): its id, spawn weight and drift look. */
export interface WreckSpawnType {
	readonly id: string;
	/** Basis points; the weights of all types sum to exactly 10000. */
	readonly weightBp: number;
	readonly look: WreckLook;
}

export interface WreckEntry {
	readonly id: string;
	/** The drift path clients draw. A dropped wreck gets a new one that hovers where it was dropped. */
	spec: DriftSpec;
	/** Server time the wreck first spawned (the anti-hoarding age cap counts from here). */
	readonly bornAt: number;
	/** Server time after which an untowed wreck is removed. */
	expiresAt: number;
	/** Wreck type id, when the table was given types (slice 3). */
	readonly typeId?: string;
	/** UserId of the player towing it, or undefined while it drifts. */
	towedBy?: number;
}

/** Mixed into every seed so nearby seeds (1, 2, 3...) start from unrelated states. */
const SEED_MIX = 0x9e3779b9;

/**
 * The generator for a seed: packages/rng's xorshift32 started from the seed xor SEED_MIX.
 * A state of zero is replaced by the package's ZERO_SEED_STATE, so no seed gets stuck.
 */
export function seedRng(seed: number): Rng {
	return new Rng(bit32.bxor(toU32(seed), SEED_MIX));
}

/** A number in [min, max) from the next draw. */
function nextRange(rng: Rng, min: number, max: number): number {
	return min + (max - min) * rng.nextFloat();
}

function around(rng: Rng, centre: Vec3, spread: number): Vec3 {
	return add(centre, vec(nextRange(rng, -spread, spread), 0, nextRange(rng, -spread, spread)));
}

/** The drift spec for a wreck seed: entry point, rest point and travel time all come from it. */
export function specFromSeed(seed: number, spawnTime: number, rules: SpawnRules, look: WreckLook): DriftSpec {
	const rng = seedRng(seed);
	return {
		seed,
		spawnTime,
		from: around(rng, rules.entryCentre, rules.entrySpread),
		to: around(rng, rules.restCentre, rules.restSpread),
		travelSeconds: nextRange(rng, rules.minTravelSeconds, rules.maxTravelSeconds),
		amplitude: look.amplitude,
		period: look.period,
	};
}

/**
 * The type index for a wreck seed: a basis-point roll from hash32("wreck:" + seed). It uses the
 * hash, not the seed generator, so adding types did not change any drift path.
 */
export function typeIndexForSeed(seed: number, weights: ReadonlyArray<number>): number {
	return pickIndex(weights, rollFromHash(hash32(`wreck:${seed}`)));
}

/**
 * After a drop the wreck stays at least this many seconds (seconds of server time), so it is
 * still there when the player walks back to it.
 */
export const DROPPED_WRECK_GRACE_SECONDS = 120;
/**
 * Anti-hoarding: drops never keep a wreck past this age (seconds since it spawned). A wreck
 * dropped after that keeps only the expiry it already had, so re-dropping cannot keep a wreck
 * forever.
 */
export const MAX_WRECK_AGE_SECONDS = 900;

/** The drift spec of a wreck hovering at `at` from `now`: same seed and sway look, no glide. */
export function hoverSpec(spec: DriftSpec, at: Vec3, now: number): DriftSpec {
	return { seed: spec.seed, spawnTime: now, from: at, to: at, travelSeconds: 0, amplitude: spec.amplitude, period: spec.period };
}

/**
 * Expiry of a wreck dropped at `now`: never earlier than it was, at least the drop grace from
 * now, but the grace never reaches past the age cap.
 */
export function dropExpiry(entry: Pick<WreckEntry, "bornAt" | "expiresAt">, now: number): number {
	return math.max(entry.expiresAt, math.min(now + DROPPED_WRECK_GRACE_SECONDS, entry.bornAt + MAX_WRECK_AGE_SECONDS));
}

export class WreckTable {
	private readonly wrecks = new Map<string, WreckEntry>();
	/** Spawn order, so iteration never depends on Map order. */
	private readonly order = new Array<string>();
	private readonly seeds: Rng;
	private counter = 0;

	constructor(
		serverSeed: number,
		private readonly clock: Clock,
		private readonly rules: SpawnRules,
		private readonly look: WreckLook,
		private readonly types?: ReadonlyArray<WreckSpawnType>,
		/**
		 * Issues wreck ids. Tables that share one source (one per zone) never issue the same id.
		 * Defaults to this table's own counter: "w1", "w2", ...
		 */
		private readonly nextId?: () => string,
	) {
		this.seeds = seedRng(serverSeed);
		this.weights = types?.map((t) => t.weightBp);
	}

	private readonly weights: ReadonlyArray<number> | undefined;

	/** Adds a wreck spawned now and returns it. Ids are "w1", "w2", ... (or from nextId). */
	spawn(): WreckEntry {
		this.counter += 1;
		const id = this.nextId !== undefined ? this.nextId() : `w${this.counter}`;
		const seed = this.seeds.nextU32();
		const types = this.types;
		const weights = this.weights;
		const picked = types && weights ? types[typeIndexForSeed(seed, weights)] : undefined;
		const now = this.clock.now();
		const entry: WreckEntry = {
			id,
			spec: specFromSeed(seed, now, this.rules, picked ? picked.look : this.look),
			bornAt: now,
			expiresAt: now + this.rules.lifetime,
			typeId: picked?.id,
		};
		this.wrecks.set(entry.id, entry);
		this.order.push(entry.id);
		return entry;
	}

	/**
	 * Adds a wreck on a given path (the first-session guide's scripted wrecks): it glides from
	 * `from` to `to` over travelSeconds, then hovers there, and is removed `lifetime` seconds from
	 * now if nobody tows it. The id comes from the same source as spawn(); the seed (drift sway
	 * only) from this table's generator.
	 */
	place(path: { readonly from: Vec3; readonly to: Vec3; readonly travelSeconds: number }, typeId: string, look: WreckLook, lifetime: number): WreckEntry {
		this.counter += 1;
		const id = this.nextId !== undefined ? this.nextId() : `w${this.counter}`;
		const now = this.clock.now();
		const entry: WreckEntry = {
			id,
			spec: {
				seed: this.seeds.nextU32(),
				spawnTime: now,
				from: path.from,
				to: path.to,
				travelSeconds: math.max(0, path.travelSeconds),
				amplitude: look.amplitude,
				period: look.period,
			},
			bornAt: now,
			expiresAt: now + lifetime,
			typeId,
		};
		this.wrecks.set(entry.id, entry);
		this.order.push(entry.id);
		return entry;
	}

	get(id: string): WreckEntry | undefined {
		return this.wrecks.get(id);
	}

	count(): number {
		return this.order.size();
	}

	/** Logical position now (where clients draw an untowed wreck). */
	positionOf(entry: WreckEntry): Vec3 {
		return sampleDrift(entry.spec, this.clock.now());
	}

	/**
	 * A towed wreck was dropped at `at`: from now on it hovers there (same seed, so the same sway
	 * look, starting at zero offset so it does not jump) and its expiry follows dropExpiry.
	 * Returns the entry, or undefined for an unknown id.
	 */
	rehome(id: string, at: Vec3): WreckEntry | undefined {
		const entry = this.wrecks.get(id);
		if (!entry) return undefined;
		const now = this.clock.now();
		entry.spec = hoverSpec(entry.spec, at, now);
		entry.expiresAt = dropExpiry(entry, now);
		return entry;
	}

	remove(id: string): boolean {
		if (!this.wrecks.delete(id)) return false;
		const i = this.order.indexOf(id);
		if (i >= 0) this.order.remove(i);
		return true;
	}

	/** Removes untowed wrecks past their expiry; returns their ids in spawn order. */
	removeExpired(): Array<string> {
		const now = this.clock.now();
		const gone = new Array<string>();
		for (const id of this.order) {
			const entry = this.wrecks.get(id);
			if (entry && entry.towedBy === undefined && now >= entry.expiresAt) {
				gone.push(id);
			}
		}
		for (const id of gone) this.remove(id);
		return gone;
	}
}
