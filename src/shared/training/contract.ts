// Names the server and client agree on for slice 3: the training remotes, the Capacitor Rig and
// the player attributes the HUD reads. The server owns the logic; this file only fixes the names.

/** RemoteEvent names added by slice 3 (in ReplicatedStorage.Remotes). */
export const TRAINING_REMOTES = {
	/** Client -> server: (action: "press" | "release"). The server stamps the time itself. */
	capacitor: "Capacitor",
	/** Client -> server: (upgradeId: string). Buy the next level; the server knows the cost. */
	buyUpgrade: "BuyUpgrade",
	/** Server -> client: (grade: ChargeGrade, gain: number). The result of a charge. */
	capacitorResult: "CapacitorResult",
	/** Server -> client: (upgradeId: string, ok: boolean, reason: string). A purchase result. */
	upgradeResult: "UpgradeResult",
} as const;

export type CapacitorAction = "press" | "release";

export function isCapacitorAction(value: unknown): value is CapacitorAction {
	return value === "press" || value === "release";
}

/** Workspace model of the Capacitor Rig. Its pivot is the base centre. */
export const CAPACITOR_RIG = "CapacitorRig";

/** Player attributes the server keeps up to date for the slice-3 HUD. */
export const TRAINING_ATTR = {
	/** Beam length in studs (auto-target cone), with the Beam Length upgrade. */
	beamLength: "BeamLength",
	/** Tension tolerance in studs, with the Tension Tolerance upgrade. */
	tolerance: "TensionTolerance",
	/** Pads on the player's dock. */
	pads: "PadCount",
} as const;

/** Player attribute holding an upgrade's level, e.g. "Upgrade_tow_speed". */
export function upgradeAttr(id: string): string {
	return `Upgrade_${id}`;
}
