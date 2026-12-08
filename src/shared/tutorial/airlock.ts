// The airlock to the Daily Derelict and the Decommission threshold banner. Pure: no Roblox APIs.
//
// The airlock stands at the -Z end of the Dock Ring deck. It is sealed for a player until their
// airlockTows-th docked tow (counted over the profile's life, never reset by the guide), then
// unseals: while daily.enabled is off it shows "Derelict opens Saturday"; with it on, the door's
// prompt enters today's course and the sign quotes BOLT-9's time on it. The server decides the state from its live flag
// and the profile, and publishes it to the player (AIRLOCK_ATTR); the client only draws it.
import { ONBOARDING } from "shared/content/generatedOnboarding";
import { formatRunTime } from "shared/daily/format";
import { Vec3, vec } from "shared/tow/vec";

/** Player attributes the server keeps for the airlock and the banner. */
export const FIRST_SESSION_ATTR = {
	/** Docked tows over the profile's life (number). */
	towsDocked: "TowsDocked",
	/** The airlock state for this player: AirlockState. */
	airlock: "AirlockState",
	/** The guide's price for the first upgrade while the upgrade step runs, else unset. */
	upgradeCost: "TutorialUpgradeCost",
	/** True while the Decommission banner should show. */
	decommissionBanner: "DecommissionBanner",
} as const;

/** Workspace model name of the airlock prop. */
export const AIRLOCK_MODEL = "HaulbeamAirlock";
/** Centre of the airlock's base on the deck, and the way its face looks (toward the docks). */
export const AIRLOCK_POSITION: Vec3 = vec(0, 0, -77);
export const AIRLOCK_FACING: Vec3 = vec(0, 0, 1);
/** Door opening, in studs. */
export const AIRLOCK_DOOR = { width: 10, height: 12 } as const;

/** sealed: fewer tows than airlockTows. teaser: unsealed, daily off. open: unsealed, daily on. */
export type AirlockState = "sealed" | "teaser" | "open";

export function isAirlockState(value: unknown): value is AirlockState {
	return value === "sealed" || value === "teaser" || value === "open";
}

/** True once a player has docked enough tows to unseal the airlock. */
export function isUnsealed(towsDocked: number): boolean {
	return towsDocked >= ONBOARDING.airlockTows;
}

export function airlockState(towsDocked: number, dailyEnabled: boolean): AirlockState {
	if (!isUnsealed(towsDocked)) return "sealed";
	return dailyEnabled ? "open" : "teaser";
}

/** True exactly when this dock is the one that unseals the airlock (funnel step daily_unsealed). */
export function unsealsNow(towsBefore: number, towsAfter: number): boolean {
	return !isUnsealed(towsBefore) && isUnsealed(towsAfter);
}

export interface AirlockSign {
	readonly title: string;
	readonly line: string;
}

/**
 * The sign over the door for a player. `boltMs` is BOLT-9's time on today's course, when the
 * server has read it: the open sign quotes it.
 */
export function airlockSign(state: AirlockState, towsDocked: number, boltMs?: number): AirlockSign {
	switch (state) {
		case "sealed": {
			const left = math.max(0, ONBOARDING.airlockTows - towsDocked);
			return { title: "AIRLOCK SEALED", line: `Tow ${left} more ${left === 1 ? "wreck" : "wrecks"} to unseal` };
		}
		case "teaser":
			return { title: "DAILY DERELICT", line: "Derelict opens Saturday" };
		case "open":
			if (boltMs !== undefined && boltMs > 0)
				return { title: "DAILY DERELICT", line: `BOLT-9 cleared today's hull in ${formatRunTime(boltMs)}. Beat him.` };
			return { title: "DAILY DERELICT", line: "Airlock open. Enter to race BOLT-9" };
	}
}

/** The Decommission threshold after n Decommissions: thresholdBase x growth^n in whole Scrap, n capped. */
export function decommissionThreshold(n: number): number {
	const d = ONBOARDING.decommission;
	const count = math.clamp(math.floor(n === n ? n : 0), 0, d.maxCount);
	let t = d.thresholdBase;
	for (let i = 0; i < count; i++) t = math.floor((t * d.growthBp) / 10000);
	return t;
}

/** The banner text while Decommission is off and the player has reached the threshold, else undefined. */
export const DECOMMISSION_BANNER = "Decommission arrives Saturday";

export function decommissionBanner(scrap: number, decommissions: number, enabled: boolean): string | undefined {
	if (enabled) return undefined;
	return scrap >= decommissionThreshold(decommissions) ? DECOMMISSION_BANNER : undefined;
}
