// The "NAME IN FEED" button (slice 13) against the real SetFeedOptOut rate limit: the label never
// says OFF while the server still sends the name, quick taps end with the server holding the
// player's last choice, and a choice the server never saves is given up without a wrong label.
// Run: scripts/test-file.sh tests/specs/optOutToggle.spec.ts
import { OPT_OUT_MAX_SENDS, OPT_OUT_SEND_SPACING_SECONDS, OptOutToggle } from "shared/feed/optOutToggle";
import { RemoteGuardState } from "shared/net/guard";
import { SetFeedOptOut } from "shared/net/remotes";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

const USER = 1414;
/** Seconds a send takes to reach the server and the attribute to come back. */
const ROUND_TRIP = 0.3;
const STEP = 0.05;

/** A server that saves accepted SetFeedOptOut calls and mirrors them back after a round trip. */
class World {
	readonly clock = new FakeClock(100);
	readonly guard = new RemoteGuardState(this.clock);
	/** The saved value on the server (true: name kept out). */
	server = false;
	/** The attribute as the client sees it. */
	attribute = false;
	private readonly inFlight = new Array<{ at: number; value: boolean }>();
	readonly toggle = new OptOutToggle();
	/** Set when the label said OFF while the server would still send the name. */
	lied = false;
	accepted = 0;
	dropped = 0;
	/** False makes the server drop every call (a profile that never loads). */
	saving = true;

	send(value: boolean | undefined): void {
		if (value === undefined) return;
		const verdict = this.guard.check(USER, SetFeedOptOut, [value]).verdict;
		if (verdict === "accept" && this.saving) {
			this.accepted += 1;
			this.server = value;
			this.inFlight.push({ at: this.clock.now() + ROUND_TRIP, value });
		} else {
			this.dropped += 1;
		}
	}

	tap(): void {
		this.send(this.toggle.tap(this.attribute, this.clock.now()));
		this.look();
	}

	/** Runs the client for `seconds`: replication, the button's update loop and its label. */
	run(seconds: number): void {
		const stopAt = this.clock.now() + seconds;
		while (this.clock.now() < stopAt) {
			this.clock.advance(STEP);
			while (this.inFlight.size() > 0 && this.inFlight[0].at <= this.clock.now()) {
				this.attribute = this.inFlight.shift()!.value;
			}
			this.send(this.toggle.update(this.attribute, this.clock.now()));
			this.look();
		}
	}

	label(): string {
		return this.toggle.label(this.attribute);
	}

	private look(): void {
		if (this.label() === "off" && this.server !== true) this.lied = true;
	}
}

describe("the NAME IN FEED button", (it) => {
	it("one tap turns the name off and the label follows the server", () => {
		const w = new World();
		expect(w.label()).toBe("on");
		w.tap();
		expect(w.label()).toBe("saving");
		w.run(3);
		expect(w.server).toBe(true);
		expect(w.label()).toBe("off");
		expect(w.lied).toBe(false);
	});
	it("three taps within a second (the dropped third call) end on the last choice, never a wrong OFF", () => {
		const w = new World();
		w.tap();
		w.run(0.35);
		w.tap();
		w.run(0.35);
		w.tap();
		w.run(6);
		expect(w.lied).toBe(false);
		expect(w.dropped).toBe(0);
		// Three taps from ON: the player wants OFF, and the server has saved it.
		expect(w.server).toBe(true);
		expect(w.attribute).toBe(true);
		expect(w.label()).toBe("off");
	});
	it("two taps before the first answer arrives end with the name ON", () => {
		const w = new World();
		w.tap();
		w.tap();
		w.run(6);
		expect(w.lied).toBe(false);
		expect(w.server).toBe(false);
		expect(w.label()).toBe("on");
	});
	it("a burst of 20 taps never trips the rate limit and settles on the last choice", () => {
		const w = new World();
		for (let i = 0; i < 20; i++) {
			w.tap();
			w.run(0.1);
		}
		w.run(8);
		expect(w.lied).toBe(false);
		expect(w.dropped).toBe(0);
		// 20 taps from ON end on ON.
		expect(w.server).toBe(false);
		expect(w.label()).toBe("on");
	});
	it("a send the rate limit drops is sent again and the server ends on the choice", () => {
		const w = new World();
		// Earlier calls (another client of the same player, say) have used up the burst.
		w.guard.check(USER, SetFeedOptOut, [false]);
		w.guard.check(USER, SetFeedOptOut, [false]);
		w.tap();
		expect(w.dropped).toBe(1);
		expect(w.label()).toBe("saving");
		w.run(5);
		expect(w.dropped >= 1).toBe(true);
		expect(w.lied).toBe(false);
		expect(w.server).toBe(true);
		expect(w.label()).toBe("off");
	});
	it("sends are spaced under the remote's rate", () => {
		expect(OPT_OUT_SEND_SPACING_SECONDS * SetFeedOptOut.ratePerSecond >= 1).toBe(true);
	});
	it("a choice the server never saves is given up after a few sends; the label shows the saved value", () => {
		const w = new World();
		w.saving = false;
		w.tap();
		w.run(OPT_OUT_SEND_SPACING_SECONDS * (OPT_OUT_MAX_SENDS + 2));
		expect(w.dropped).toBe(OPT_OUT_MAX_SENDS);
		expect(w.lied).toBe(false);
		expect(w.label()).toBe("on");
		w.run(5);
		expect(w.dropped).toBe(OPT_OUT_MAX_SENDS);
	});
});
