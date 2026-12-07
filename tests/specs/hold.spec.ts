// Hold-to-tow state machine: press, release, server replies, the "+1" toast and (slice 3) the
// overload bzzt.
import { HoldEffect, HoldEvent, HoldState, IDLE, stepHold } from "shared/tow/hold";
import { describe, expect } from "./harness";

function kinds(effects: ReadonlyArray<HoldEffect>): string {
	return effects.map((e) => e.kind).join(",");
}

function run(events: HoldEvent[]): { state: HoldState; effects: string[] } {
	let state = IDLE;
	const effects = new Array<string>();
	for (const e of events) {
		const step = stepHold(state, e);
		state = step.state;
		effects.push(kinds(step.effects));
	}
	return { state, effects };
}

describe("stepHold", (it) => {
	it("press with a target sends a lock and shows the beam", () => {
		const r = run([{ kind: "press", targetId: "w1" }]);
		expect(r.state.kind).toBe("locking");
		expect(r.effects[0]).toBe("sendLock,showBeam");
	});
	it("press with no target does nothing", () => {
		const r = run([{ kind: "press", targetId: undefined }]);
		expect(r.state.kind).toBe("idle");
		expect(r.effects[0]).toBe("");
	});
	it("a server lock moves locking to towing", () => {
		const r = run([
			{ kind: "press", targetId: "w1" },
			{ kind: "locked", wreckId: "w1" },
		]);
		expect(r.state.kind).toBe("towing");
		expect(r.effects[1]).toBe("");
	});
	it("release while towing drops and hides the beam", () => {
		const r = run([
			{ kind: "press", targetId: "w1" },
			{ kind: "locked", wreckId: "w1" },
			{ kind: "release" },
		]);
		expect(r.state.kind).toBe("idle");
		expect(r.effects[2]).toBe("sendDrop,hideBeam");
	});
	it("a lock that arrives after release is dropped again", () => {
		const r = run([{ kind: "press", targetId: "w1" }, { kind: "release" }, { kind: "locked", wreckId: "w1" }]);
		expect(r.state.kind).toBe("idle");
		expect(r.effects[2]).toBe("sendDrop");
	});
	it("a rejected lock hides the beam", () => {
		const r = run([
			{ kind: "press", targetId: "w1" },
			{ kind: "rejected", wreckId: "w1" },
		]);
		expect(r.state.kind).toBe("idle");
		expect(r.effects[1]).toBe("hideBeam");
	});
	it("an overload ends the tow, hides the beam and plays the bzzt", () => {
		const r = run([
			{ kind: "press", targetId: "w1" },
			{ kind: "locked", wreckId: "w1" },
			{ kind: "overloaded", wreckId: "w1" },
		]);
		expect(r.state.kind).toBe("idle");
		expect(r.effects[2]).toBe("hideBeam,bzzt");
	});
	it("an overload confirmed just after release still plays the bzzt", () => {
		const r = run([
			{ kind: "press", targetId: "w1" },
			{ kind: "locked", wreckId: "w1" },
			{ kind: "release" },
			{ kind: "overloaded", wreckId: "w1" },
		]);
		expect(r.state.kind).toBe("idle");
		expect(r.effects[3]).toBe("bzzt");
	});
	it("a server drop (reset) ends the tow", () => {
		const r = run([
			{ kind: "press", targetId: "w1" },
			{ kind: "locked", wreckId: "w1" },
			{ kind: "dropped", wreckId: "w1" },
		]);
		expect(r.state.kind).toBe("idle");
		expect(r.effects[2]).toBe("hideBeam");
	});
	it("replies about another wreck are ignored", () => {
		const r = run([
			{ kind: "press", targetId: "w1" },
			{ kind: "rejected", wreckId: "w2" },
		]);
		expect(r.state.kind).toBe("locking");
		expect(r.effects[1]).toBe("");
	});
	it("a dock ends the tow and pops the toast", () => {
		const r = run([
			{ kind: "press", targetId: "w1" },
			{ kind: "locked", wreckId: "w1" },
			{ kind: "docked", wreckId: "w1" },
		]);
		expect(r.state.kind).toBe("idle");
		expect(r.effects[2]).toBe("hideBeam,toast");
	});
	it("a dock confirmed just after release still pops the toast", () => {
		const r = run([
			{ kind: "press", targetId: "w1" },
			{ kind: "locked", wreckId: "w1" },
			{ kind: "release" },
			{ kind: "docked", wreckId: "w1" },
		]);
		expect(r.effects[3]).toBe("toast");
	});
	it("a second press while towing is ignored", () => {
		const r = run([
			{ kind: "press", targetId: "w1" },
			{ kind: "press", targetId: "w2" },
		]);
		expect(r.state.kind === "locking" && r.state.wreckId === "w1").toBe(true);
		expect(r.effects[1]).toBe("");
	});
});
