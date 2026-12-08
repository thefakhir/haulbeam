// The Salvage Drive meter: a server-wide count of docked tows. When it reaches its target, a Bonus
// Storm starts for everyone in the server and the names of the players who towed for it go up on
// the beacon. The server owns one meter; clients only read what the server publishes.
// Pure: no Roblox services, so Lune specs can drive it with a fake clock.
//
// Rules (decided for slice 12):
// - The target is the solo target plus extraPlayerTargetBp of it per extra player, so it rises
//   with the player count but slower than the count: more players fill it faster.
// - The target follows the player count live. If players leave and the meter is already at the
//   new target, it fills at once.
// - While a storm runs the meter is locked: tows do not count, so storms never run back to back.
//   When the storm ends the meter starts again from zero.
// - Contributions are kept by userId, so a player who rejoins keeps theirs. A player who left
//   keeps their name on the beacon, but only players still in the server get the reward.

const BP = 10000;

export interface DriveRules {
	readonly soloTargetTows: number;
	readonly extraPlayerTargetBp: number;
	readonly pointsPerTow: number;
	readonly storm: { readonly durationSeconds: number; readonly mutationOddsBp: number };
	readonly maxBeaconNames: number;
}

export interface Contributor {
	readonly userId: number;
	readonly name: string;
	readonly tows: number;
}

/** What happened when the meter filled. */
export interface DriveFill {
	/** Everyone who towed for this drive, most tows first (ties: first to tow first). */
	readonly contributors: ReadonlyArray<Contributor>;
	readonly stormEndsAt: number;
}

/** The meter's target for a player count (at least one player). */
export function driveTarget(rules: DriveRules, players: number): number {
	const n = math.max(1, math.floor(players));
	return math.ceil((rules.soloTargetTows * rules.pointsPerTow * (BP + rules.extraPlayerTargetBp * (n - 1))) / BP);
}

interface Entry {
	name: string;
	tows: number;
	order: number;
}

export class DriveMeter {
	private progress = 0;
	private players = 1;
	private stormEnds = 0;
	/** Set when a storm starts; the meter goes back to zero once, when that storm ends. */
	private resetPending = false;
	private entries = new Map<number, Entry>();
	private nextOrder = 0;
	private beacon: ReadonlyArray<string> = [];

	constructor(private readonly rules: DriveRules) {}

	target(): number {
		return driveTarget(this.rules, this.players);
	}

	/** Meter points so far, never above the target. */
	points(): number {
		return math.min(this.progress, this.target());
	}

	stormActive(now: number): boolean {
		return now < this.stormEnds;
	}

	/** When the current storm ends (server time), or 0 when none has run. */
	stormEndsAt(): number {
		return this.stormEnds;
	}

	/** The names on the beacon: the last filled drive's contributors, most tows first. */
	beaconNames(): ReadonlyArray<string> {
		return this.beacon;
	}

	/** Tows a player has added to the drive now being filled. */
	towsOf(userId: number): number {
		return this.entries.get(userId)?.tows ?? 0;
	}

	/** Mutation odds multiplier in basis points: the storm's while it runs, else 10000. */
	mutationOddsBp(now: number): number {
		return this.stormActive(now) ? this.rules.storm.mutationOddsBp : BP;
	}

	/** The player count changed. Returns the fill if the meter is now at its (lower) target. */
	setPlayers(count: number, now: number): DriveFill | undefined {
		this.players = math.max(1, math.floor(count));
		this.update(now);
		return this.fillIfFull(now);
	}

	/**
	 * Ends a storm that has run out: the meter starts again from zero. Returns true when it did,
	 * so the caller republishes. Safe to call every tick.
	 */
	update(now: number): boolean {
		if (!this.resetPending || this.stormActive(now)) return false;
		this.resetPending = false;
		this.progress = 0;
		return true;
	}

	/**
	 * One docked tow by a player, checked by the server. Returns whether it counted (not during a
	 * storm) and the fill if this tow filled the meter.
	 */
	addTow(userId: number, name: string, now: number): { readonly counted: boolean; readonly fill?: DriveFill } {
		this.update(now);
		if (this.stormActive(now)) return { counted: false };
		let entry = this.entries.get(userId);
		if (!entry) {
			entry = { name, tows: 0, order: this.nextOrder };
			this.nextOrder += 1;
			this.entries.set(userId, entry);
		}
		entry.name = name;
		entry.tows += 1;
		this.progress += this.rules.pointsPerTow;
		return { counted: true, fill: this.fillIfFull(now) };
	}

	private fillIfFull(now: number): DriveFill | undefined {
		if (this.stormActive(now) || this.progress === 0 || this.progress < this.target()) return undefined;
		const list = new Array<Contributor & { order: number }>();
		for (const [userId, e] of this.entries) list.push({ userId, name: e.name, tows: e.tows, order: e.order });
		list.sort((a, b) => (a.tows !== b.tows ? a.tows > b.tows : a.order < b.order));
		const contributors = list.map((c): Contributor => ({ userId: c.userId, name: c.name, tows: c.tows }));
		const names = new Array<string>();
		for (const c of contributors) {
			if (names.size() >= this.rules.maxBeaconNames) break;
			names.push(c.name);
		}
		this.beacon = names;
		this.entries = new Map();
		this.nextOrder = 0;
		this.progress = this.target();
		this.stormEnds = now + this.rules.storm.durationSeconds;
		this.resetPending = true;
		return { contributors, stormEndsAt: this.stormEnds };
	}
}

/** Scrap a contributor gets when the meter fills: some seconds of their dock rate, at least a minimum. */
export function driveReward(dockRateBp: number, rewardDockSeconds: number, rewardMinScrap: number): number {
	return math.max(rewardMinScrap, math.floor((dockRateBp * rewardDockSeconds) / BP));
}

/**
 * Where a contributor stands when the meter fills:
 * - present: in the server with a loaded, writable profile;
 * - absent: not in the server, or no profile loaded;
 * - leaving: the player whose leaving filled the meter (they lowered the target on the way out);
 * - frozen: the profile is frozen, so nothing may be written to it.
 */
export type PayeeState = "present" | "absent" | "leaving" | "frozen";

export interface Payee {
	readonly state: PayeeState;
	/** The contributor's dock rate in basis points per second; read only when present. */
	readonly dockRateBp: number;
}

export interface DrivePayout {
	readonly userId: number;
	readonly amount: number;
}

/**
 * Who gets paid when the meter fills, and how much: every contributor who is present gets
 * driveReward of their own dock rate; anyone absent, leaving or frozen gets nothing. One payout
 * per userId, in contributor order. The server only applies the result.
 */
export function drivePayouts(
	contributors: ReadonlyArray<Contributor>,
	payee: (userId: number) => Payee,
	rewardDockSeconds: number,
	rewardMinScrap: number,
): Array<DrivePayout> {
	const out = new Array<DrivePayout>();
	const seen = new Set<number>();
	for (const c of contributors) {
		if (seen.has(c.userId)) continue;
		seen.add(c.userId);
		const p = payee(c.userId);
		if (p.state !== "present") continue;
		out.push({ userId: c.userId, amount: driveReward(p.dockRateBp, rewardDockSeconds, rewardMinScrap) });
	}
	return out;
}
