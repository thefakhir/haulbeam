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
	readonly spec: DriftSpec;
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
		const entry: WreckEntry = {
			id,
			spec: specFromSeed(seed, this.clock.now(), this.rules, picked ? picked.look : this.look),
			typeId: picked?.id,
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

	remove(id: string): boolean {
		if (!this.wrecks.delete(id)) return false;
		const i = this.order.indexOf(id);
		if (i >= 0) this.order.remove(i);
		return true;
	}

	/** Removes untowed wrecks past their lifetime; returns their ids in spawn order. */
	removeExpired(): Array<string> {
		const now = this.clock.now();
		const gone = new Array<string>();
		for (const id of this.order) {
			const entry = this.wrecks.get(id);
			if (entry && entry.towedBy === undefined && now - entry.spec.spawnTime >= this.rules.lifetime) {
				gone.push(id);
			}
		}
		for (const id of gone) this.remove(id);
		return gone;
	}
}
