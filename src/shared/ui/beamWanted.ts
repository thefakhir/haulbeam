// When the touch BEAM button is on screen (client/towClient.ts). Pure, so a Lune spec checks it.
//
// BEAM sits bottom right, where the menu panels placed "right" (ZONES) and the wide MY DOCK panel
// reach on a phone held sideways. While any menu is open BEAM steps aside, so it never covers or
// takes taps from a panel's buttons; closing the menu brings it back, showing the current tow state.
// It is also off during a Daily Derelict run (no wrecks there, and the run's buttons sit bottom right).

export interface BeamWantedInput {
	/** The device has a touch screen. */
	readonly touch: boolean;
	/** A Daily Derelict run is in progress. */
	readonly dailyRunning: boolean;
	/** A menu panel is open (the menu rail's open menu). */
	readonly menuOpen: boolean;
}

export function beamWanted(s: BeamWantedInput): boolean {
	return s.touch && !s.dailyRunning && !s.menuOpen;
}
