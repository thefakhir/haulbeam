// Beam and dock upgrades (PLAN 1.3, 1.5): buying a level through the ledger (sink "upgrade"),
// and what the levels a player owns do to their beam and dock. Pure: no Roblox services.
import { burnScrap } from "@haulbeam/ledger";
import {
	DockConstants,
	MassBandId,
	TowConstants,
	TrainingConstants,
	UPGRADES,
	UpgradeId,
	UpgradeLevel,
} from "shared/content/generated";
import { ProfileV1 } from "shared/profile/schema";
import { massBandOf, towSpeedFor } from "./weight";

/** The ledger sink every upgrade purchase burns into. */
export const SINK_UPGRADE = "upgrade";

/** The part of a profile upgrades read. */
export interface UpgradeHolder {
	readonly upgrades: { readonly [K in UpgradeId]?: number };
}

export function isUpgradeId(value: unknown): value is UpgradeId {
	return typeIs(value, "string") && UPGRADES[value as UpgradeId] !== undefined;
}

/** The level owned, held to 0..max levels; a missing or broken value counts as 0. */
export function levelOf(holder: UpgradeHolder, id: UpgradeId): number {
	const raw = holder.upgrades[id];
	if (raw === undefined || !(raw >= 0) || raw === math.huge) return 0;
	return math.min(math.floor(raw), UPGRADES[id].levels.size());
}

export function maxLevel(id: UpgradeId): number {
	return UPGRADES[id].levels.size();
}

/** The next level to buy, or undefined at the top. */
export function nextLevel(holder: UpgradeHolder, id: UpgradeId): UpgradeLevel | undefined {
	const level = levelOf(holder, id);
	return level < maxLevel(id) ? UPGRADES[id].levels[level] : undefined;
}

/** The upgrade's total effect at the owned level (0 at level 0). */
export function upgradeValue(holder: UpgradeHolder, id: UpgradeId): number {
	const level = levelOf(holder, id);
	return level === 0 ? 0 : UPGRADES[id].levels[level - 1].value;
}

export type BuyResult =
	| { readonly ok: true; readonly id: UpgradeId; readonly level: number; readonly cost: number }
	| { readonly ok: false; readonly id: UpgradeId; readonly reason: "max_level" | "not_enough_scrap" };

/**
 * Buys the next level: burns its cost through the ledger (sink "upgrade") and raises the level
 * in the same step. Refused, with nothing changed, at the top level or without enough Scrap.
 * `cost` replaces the content price (the first-session guide's price, shared/tutorial/price);
 * the server computes it, never the client.
 */
export function buyUpgrade(data: ProfileV1, id: UpgradeId, cost?: number): BuyResult {
	const upcoming = nextLevel(data, id);
	if (upcoming === undefined) return { ok: false, id, reason: "max_level" };
	const level = levelOf(data, id) + 1;
	const price = cost ?? upcoming.cost;
	if (!burnScrap(data, SINK_UPGRADE, price)) return { ok: false, id, reason: "not_enough_scrap" };
	data.upgrades[id] = level;
	return { ok: true, id, level, cost: price };
}

/** Dock pads the player has: the base count, or the Dock Pads level's total. */
export function padCountOf(holder: UpgradeHolder, dock: DockConstants): number {
	return math.max(dock.padCount, upgradeValue(holder, "pad_slots"));
}

/** The most pads any player can have: the top Dock Pads level, or the base count. */
export function maxPadCount(dock: DockConstants): number {
	const levels = UPGRADES.pad_slots.levels;
	return levels.size() > 0 ? math.max(dock.padCount, levels[levels.size() - 1].value) : dock.padCount;
}

/** Beam length in studs, with the Beam Length upgrade. */
export function beamLengthOf(holder: UpgradeHolder, tow: TowConstants): number {
	return tow.beamLengthStuds + upgradeValue(holder, "beam_length");
}

/** Tension tolerance in studs, with the Tension Tolerance upgrade. */
export function toleranceOf(holder: UpgradeHolder, tow: TowConstants): number {
	return tow.tensionToleranceStuds + upgradeValue(holder, "tension_tolerance");
}

/** Everything one tow runs on, fixed when the beam locks. */
export interface TowParams {
	readonly mass: number;
	readonly band: MassBandId;
	/** Studs per second: AlignPosition MaxVelocity, and the speed the dock checks allow. */
	readonly speed: number;
	readonly beamLength: number;
	readonly ropeLength: number;
	readonly tolerance: number;
}

export interface PowerHolder extends UpgradeHolder {
	readonly beamPower: number;
}

/** The tow parameters for a player (Beam Power and upgrades) and a wreck mass. */
export function towParamsFor(
	holder: PowerHolder,
	mass: number,
	tow: TowConstants,
	training: TrainingConstants,
): TowParams {
	return {
		mass,
		band: massBandOf(mass, training).id,
		speed: towSpeedFor(mass, holder.beamPower, upgradeValue(holder, "tow_speed"), tow, training),
		beamLength: beamLengthOf(holder, tow),
		ropeLength: tow.ropeLengthStuds,
		tolerance: toleranceOf(holder, tow),
	};
}

/**
 * The tow constants for one tow: the content values with this tow's speed and beam length, so
 * the lock range, the path check and the minimum dock time all use what this tow can really do.
 */
export function towRulesFor(params: TowParams, tow: TowConstants): TowConstants {
	return { ...tow, towSpeedStudsPerSecond: params.speed, beamLengthStuds: params.beamLength };
}
