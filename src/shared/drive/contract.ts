// Names shared by the server and client for the Salvage Drive: a Folder in ReplicatedStorage whose
// attributes the server sets. There is no client-to-server remote: the meter counts docked tows the
// server has already checked, so a client cannot add to it. Pure: no Roblox services.

/** The Folder in ReplicatedStorage that carries the drive state. */
export const DRIVE_FOLDER = "HaulbeamDrive";

export const DRIVE_ATTR = {
	/** Meter points so far. */
	points: "Points",
	/** Points that fill the meter (follows the player count). */
	target: "Target",
	/** Server time (Workspace:GetServerTimeNow) the current or last Bonus Storm ends; 0 for none. */
	stormEndsAt: "StormEndsAt",
	/** Mutation odds multiplier in basis points while the storm runs. */
	stormOddsBp: "StormOddsBp",
	/** The beacon's contributor names, joined by NAME_SEPARATOR. */
	names: "Names",
} as const;

/** Display names never hold a newline, so it separates them. */
export const NAME_SEPARATOR = "\n";

/** The beacon names as an attribute value. */
export function encodeNames(names: ReadonlyArray<string>): string {
	return names.join(NAME_SEPARATOR);
}

/** The beacon names from an attribute value. */
export function decodeNames(value: unknown): Array<string> {
	if (!typeIs(value, "string") || value === "") return [];
	return value.split(NAME_SEPARATOR);
}

/**
 * The meter line the HUD shows. The storm line names no odds: it may only claim "mutation odds x2"
 * once the spawn roll really uses the storm table (stormRollTable), or it would show untrue odds.
 */
export function meterText(points: number, target: number, stormSecondsLeft: number): string {
	if (stormSecondsLeft > 0) {
		const s = math.ceil(stormSecondsLeft);
		return `BONUS STORM ${math.floor(s / 60)}:${string.format("%02d", s % 60)}`;
	}
	return `SALVAGE DRIVE ${points}/${target}`;
}

/** The text that scrolls on the beacon: the names, or a prompt before the first fill. */
export function beaconText(names: ReadonlyArray<string>): string {
	if (names.size() === 0) return "SALVAGE DRIVE · every tow fills the meter";
	return `THANK YOU  ·  ${names.join("  ·  ")}`;
}

/** The beacon mast Model in Workspace; the client adds the scrolling names and the sparks to it. */
export const BEACON_NAME = "SalvageBeacon";
/** The beacon's art key (content/art.json5) and primitive fallback name. */
export const BEACON_ASSET = "beacon_mast";
/** The ledger source the Drive reward mints from. */
export const SOURCE_DRIVE = "drive";
