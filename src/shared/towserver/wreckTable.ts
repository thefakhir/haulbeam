// Lives under shared/ only so Lune specs (which run from ReplicatedStorage) can load it;
// the client does not use it.
// The server's logical table of drifting wrecks: id, drift spec and who (if anyone) is towing
// it. No parts, no services; Spawn mirrors it into ReplicatedStorage for clients, which draw
// the same path with shared/tow/drift.

import { Clock } from "shared/clock";
import { DriftSpec, sampleDrift } from "shared/tow/drift";
import { Vec3, add, vec } from "shared/tow/vec";
import { SpawnRules } from "./rules";
import { SeedStream, seedStream } from "./seedStream";

export interface WreckLook {
	readonly amplitude: number;
	readonly period: number;
}

export interface WreckEntry {
	readonly id: string;
	readonly spec: DriftSpec;
	/** UserId of the player towing it, or undefined while it drifts. */
	towedBy?: number;
}

function around(rng: SeedStream, centre: Vec3, spread: number): Vec3 {
	return add(centre, vec(rng.nextRange(-spread, spread), 0, rng.nextRange(-spread, spread)));
}

/** The drift spec for a wreck seed: entry point, rest point and travel time all come from it. */
export function specFromSeed(seed: number, spawnTime: number, rules: SpawnRules, look: WreckLook): DriftSpec {
	const rng = seedStream(seed);
	return {
		seed,
		spawnTime,
		from: around(rng, rules.entryCentre, rules.entrySpread),
		to: around(rng, rules.restCentre, rules.restSpread),
		travelSeconds: rng.nextRange(rules.minTravelSeconds, rules.maxTravelSeconds),
		amplitude: look.amplitude,
		period: look.period,
	};
}

export class WreckTable {
	private readonly wrecks = new Map<string, WreckEntry>();
	/** Spawn order, so iteration never depends on Map order. */
	private readonly order = new Array<string>();
	private readonly seeds: SeedStream;
	private counter = 0;

	constructor(
		serverSeed: number,
		private readonly clock: Clock,
		private readonly rules: SpawnRules,
		private readonly look: WreckLook,
	) {
		this.seeds = seedStream(serverSeed);
	}

	/** Adds a wreck spawned now and returns it. Ids are "w1", "w2", ... */
	spawn(): WreckEntry {
		this.counter += 1;
		const entry: WreckEntry = {
			id: `w${this.counter}`,
			spec: specFromSeed(this.seeds.nextU32(), this.clock.now(), this.rules, this.look),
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
