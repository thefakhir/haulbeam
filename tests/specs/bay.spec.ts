// Dock bays: each plot's own bay beside the plot, plus the central bay; claim bay choice.
import { DOCK, TOW } from "shared/content/generated";
import { plotOrigin, plotSize } from "shared/fleet/layout";
import { CENTRAL_BAY, claimBay, claimBayFor, homeBayAt, homeBays, plotBay, shouldClaimHome } from "shared/tow/bay";
import { maxPadCount } from "shared/training/upgrades";
import { insideBay } from "shared/towserver/validation";
import { SERVER_TOW_RULES } from "shared/towserver/rules";
import { vec } from "shared/tow/vec";
import { describe, expect } from "./harness";

function overlaps(a: { centre: { x: number; z: number }; halfSize: { x: number; z: number } }, b: typeof a): boolean {
	return (
		math.abs(a.centre.x - b.centre.x) < a.halfSize.x + b.halfSize.x &&
		math.abs(a.centre.z - b.centre.z) < a.halfSize.z + b.halfSize.z
	);
}

describe("plot bays", (it) => {
	it("sit beside each plot on the deck-centre side, clear of the plot deck", () => {
		const size = plotSize(maxPadCount(DOCK), DOCK.padSpacingStuds);
		let ok = true;
		for (let i = 0; i < DOCK.plotCount; i++) {
			const bay = plotBay(i);
			const o = plotOrigin(i);
			if (bay.centre.z !== o.z) ok = false;
			if (math.abs(bay.centre.x) >= math.abs(o.x)) ok = false;
			const plotBox = { centre: o, halfSize: vec(size.x / 2, 1, size.z / 2) };
			if (overlaps(bay, plotBox)) ok = false;
		}
		expect(ok).toBe(true);
	});
	it("never overlap each other or the central bay", () => {
		let ok = true;
		for (let i = 0; i < DOCK.plotCount; i++) {
			if (overlaps(plotBay(i), CENTRAL_BAY)) ok = false;
			for (let j = i + 1; j < DOCK.plotCount; j++) if (overlaps(plotBay(i), plotBay(j))) ok = false;
		}
		expect(ok).toBe(true);
	});
	it("are big enough that a wreck trailing a character who stops in the middle is inside", () => {
		// The wreck trails followBehind studs behind and followAbove above the root (about 3 up).
		const bay = plotBay(0);
		const root = vec(bay.centre.x, 3, bay.centre.z);
		for (const dir of [vec(1, 0, 0), vec(-1, 0, 0), vec(0, 0, 1), vec(0, 0, -1)]) {
			const wreck = vec(
				root.x + dir.x * SERVER_TOW_RULES.followBehind,
				root.y + SERVER_TOW_RULES.followAbove,
				root.z + dir.z * SERVER_TOW_RULES.followBehind,
			);
			expect(insideBay(wreck, bay)).toBe(true);
		}
		expect(TOW.dockBayRadiusStuds > SERVER_TOW_RULES.followBehind).toBe(true);
	});
});

describe("home bays", (it) => {
	it("are the player's own bay first, then the central one", () => {
		const bays = homeBays(3);
		expect(bays.size()).toBe(2);
		expect(bays[0].centre.x).toBe(plotBay(3).centre.x);
		expect(bays[1]).toBe(CENTRAL_BAY);
	});
	it("are only the central bay before the player has a plot", () => {
		expect(homeBays(undefined).size()).toBe(1);
	});
	it("find the bay a wreck is in, and not another player's bay", () => {
		expect(homeBayAt(plotBay(2).centre, 2) !== undefined).toBe(true);
		expect(homeBayAt(CENTRAL_BAY.centre, 2)).toBe(CENTRAL_BAY);
		expect(homeBayAt(plotBay(5).centre, 2)).toBe(undefined);
		expect(homeBayAt(vec(0, 6, 120), 2)).toBe(undefined);
	});
	it("check a claim against the bay the wreck is in, else the player's own bay", () => {
		expect(claimBay(CENTRAL_BAY.centre, 1)).toBe(CENTRAL_BAY);
		expect(claimBay(vec(0, 6, 120), 1).centre.x).toBe(plotBay(1).centre.x);
	});
});

describe("instant dock bay choice", (it) => {
	it("checks a claim against the bay the character stands in, even with the wreck outside", () => {
		const own = plotBay(4);
		const character = vec(own.centre.x, 3, own.centre.z);
		const wreck = vec(0, 6, 120);
		expect(claimBayFor(wreck, character, 4).centre.x).toBe(own.centre.x);
		expect(claimBayFor(wreck, CENTRAL_BAY.centre, 4)).toBe(CENTRAL_BAY);
	});
	it("falls back to the wreck's bay, then the player's own bay", () => {
		expect(claimBayFor(CENTRAL_BAY.centre, vec(0, 3, 120), 2)).toBe(CENTRAL_BAY);
		expect(claimBayFor(vec(0, 6, 120), undefined, 2).centre.x).toBe(plotBay(2).centre.x);
	});
	it("never picks another player's bay for the character", () => {
		const other = plotBay(5);
		expect(claimBayFor(vec(0, 6, 120), other.centre, 2).centre.x).toBe(plotBay(2).centre.x);
	});
	it("has the client claim as soon as the character or the wreck is in a home bay", () => {
		const own = plotBay(1);
		const inOwn = vec(own.centre.x, 3, own.centre.z);
		expect(shouldClaimHome(inOwn, undefined, 1)).toBe(true);
		expect(shouldClaimHome(vec(0, 3, 120), own.centre, 1)).toBe(true);
		expect(shouldClaimHome(vec(0, 3, 120), vec(0, 6, 120), 1)).toBe(false);
		expect(shouldClaimHome(plotBay(6).centre, undefined, 1)).toBe(false);
	});
});
