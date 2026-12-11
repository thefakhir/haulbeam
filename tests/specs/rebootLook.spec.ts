// The dock-to-bot timeline (shared/fleet/rebootLook): the wreck settles before the bot assembles,
// the reboot is a 1-1.5 s moment, the card comes after the eyes and holds long enough to read,
// the server keeps the wreck as long as the client shows it, and the flight plan lands the wreck
// on the pad top (near) or on the deck under it (far).
// Run: scripts/test-file.sh tests/specs/rebootLook.spec.ts
import {
	FAR_FLIGHT_STUDS,
	REBOOT_TIMELINE,
	REVEAL_CARD,
	REVEAL_FRESH_SECONDS,
	dockFlightPlan,
	dockFlightSeconds,
	partStartAt,
	rebootMomentSeconds,
	revealCardScale,
} from "shared/fleet/rebootLook";
import { DOCK_FLIGHT_LIFT, DOCK_FLIGHT_SECONDS } from "shared/tow/contract";
import { describe, expect } from "./harness";

const T = REBOOT_TIMELINE;

describe("reboot timeline", (it) => {
	it("settles the wreck on the pad before the first part moves", () => {
		expect(T.flyIn + T.settle <= T.assembleAt + 1e-9).toBe(true);
	});
	it("fades the wreck out while the parts come in, not before", () => {
		expect(dockFlightSeconds() > T.assembleAt).toBe(true);
		expect(dockFlightSeconds() <= T.assembleAt + T.assembleSpan).toBe(true);
	});
	it("makes the reboot a 1-1.5 s moment: parts in, then the eyes and burst", () => {
		const moment = rebootMomentSeconds();
		expect(moment >= 1 && moment <= 1.5 + 1e-9).toBe(true);
		// Every part is in place before the eyes light.
		expect(T.assembleAt + T.assembleSpan + T.partMove <= T.eyesAt + 1e-9).toBe(true);
	});
	it("brings the card up after the eyes and holds it long enough to read", () => {
		expect(T.cardAt > T.eyesAt).toBe(true);
		expect(T.cardHold >= 4).toBe(true);
	});
	it("replays a reboot first seen up to the card, and not one long past", () => {
		expect(REVEAL_FRESH_SECONDS > T.cardAt).toBe(true);
		expect(REVEAL_FRESH_SECONDS <= 6).toBe(true);
	});
	it("keeps the docked wreck on the server as long as the client shows it", () => {
		expect(DOCK_FLIGHT_SECONDS).toBe(dockFlightSeconds());
	});
	it("spreads the parts over the assembly in reveal order", () => {
		expect(partStartAt(0, 4)).toBe(T.assembleAt);
		expect(partStartAt(4, 4)).toBe(T.assembleAt + T.assembleSpan);
		expect(partStartAt(2, 4) > partStartAt(1, 4)).toBe(true);
		expect(partStartAt(3, 0)).toBe(T.assembleAt);
		// FleetView counts from the lowest body order (trim is 1): orders 1..4 become 0..3.
		expect(partStartAt(1 - 1, 4 - 1)).toBe(T.assembleAt);
		expect(partStartAt(4 - 1, 4 - 1)).toBe(T.assembleAt + T.assembleSpan);
	});
});

describe("dock flight plan", (it) => {
	const target = { x: 100, y: 10 + DOCK_FLIGHT_LIFT, z: 40 };
	it("flies a near wreck over the pad, lowers it onto the pad top and fades it there", () => {
		const plan = dockFlightPlan({ x: 90, y: 14, z: 30 }, target, DOCK_FLIGHT_LIFT, 1.2, undefined);
		expect(plan.size()).toBe(3);
		const [over, down, fade] = [plan[0], plan[1], plan[2]];
		// Rests with its bottom on the pad top (y 10).
		expect(math.abs(down.to.y - 1.2 - 10) < 1e-9).toBe(true);
		expect(over.to.y > down.to.y).toBe(true);
		expect(over.to.x).toBe(100);
		expect(fade.kind).toBe("fade");
		expect(fade.to.y).toBe(down.to.y);
		let total = 0;
		for (const leg of plan) total += leg.seconds;
		expect(math.abs(total - dockFlightSeconds()) < 1e-9).toBe(true);
	});
	it("drops a far wreck onto the deck under it and lifts it away as it fades", () => {
		const from = { x: 0, y: 8, z: 0 };
		const far = { x: FAR_FLIGHT_STUDS + 10, y: target.y, z: 0 };
		const plan = dockFlightPlan(from, far, DOCK_FLIGHT_LIFT, 1, 2);
		expect(plan.size()).toBe(2);
		expect(plan[0].to.x).toBe(0);
		expect(plan[0].to.y).toBe(3);
		expect(plan[0].kind).toBe("settle");
		expect(plan[1].kind).toBe("fade");
		expect(plan[1].to.y > plan[0].to.y).toBe(true);
		let total = 0;
		for (const leg of plan) total += leg.seconds;
		expect(math.abs(total - dockFlightSeconds()) < 1e-9).toBe(true);
		// With no deck found it still lowers, never rises, before the fade.
		const blind = dockFlightPlan(from, far, DOCK_FLIGHT_LIFT, 1, undefined);
		expect(blind[0].to.y < from.y).toBe(true);
	});
});

describe("reveal card size", (it) => {
	it("is full size on a phone held sideways and wider screens", () => {
		expect(revealCardScale(667)).toBe(1);
		expect(revealCardScale(1920)).toBe(1);
	});
	it("shrinks on a narrow phone, never below its floor", () => {
		const s = revealCardScale(375);
		expect(s < 1 && s >= REVEAL_CARD.minScale).toBe(true);
		expect(REVEAL_CARD.width * s <= 375 - REVEAL_CARD.margin * 2 + 1e-9).toBe(true);
		expect(revealCardScale(200)).toBe(REVEAL_CARD.minScale);
	});
	it("is bigger than the old 300 x 132 card", () => {
		expect(REVEAL_CARD.width >= 400 && REVEAL_CARD.height >= 160).toBe(true);
	});
});
