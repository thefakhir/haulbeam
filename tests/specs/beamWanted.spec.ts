// The touch BEAM button (shared/ui/beamWanted.ts): on for touch, off during a Daily Derelict run
// and while any menu is open, so it never covers a menu panel's buttons on a phone.
import { beamWanted } from "shared/ui/beamWanted";
import { describe, expect } from "./harness";

describe("BEAM button", (it) => {
	it("shows on a touch screen with no menu open and no Daily run", () => {
		expect(beamWanted({ touch: true, dailyRunning: false, menuOpen: false })).toBe(true);
	});
	it("steps aside while a menu is open and comes back when it closes", () => {
		expect(beamWanted({ touch: true, dailyRunning: false, menuOpen: true })).toBe(false);
		expect(beamWanted({ touch: true, dailyRunning: false, menuOpen: false })).toBe(true);
	});
	it("stays off during a Daily Derelict run", () => {
		expect(beamWanted({ touch: true, dailyRunning: true, menuOpen: false })).toBe(false);
		expect(beamWanted({ touch: true, dailyRunning: true, menuOpen: true })).toBe(false);
	});
	it("never shows without a touch screen", () => {
		for (const dailyRunning of [false, true]) {
			for (const menuOpen of [false, true]) {
				expect(beamWanted({ touch: false, dailyRunning, menuOpen })).toBe(false);
			}
		}
	});
});
