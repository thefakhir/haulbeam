// The Registry remotes (slice 7) through RemoteGuard: EquipCosmetic(slot, id | "") and
// RegistryOpened(). Malformed payloads are rejected and counted; floods are dropped silently; both
// wait for Ready and a loaded profile; neither moves value, so neither takes the economy mutex.
import { RemoteGuardState } from "shared/net/guard";
import { dispatchRemote } from "shared/net/dispatch";
import { EconomyMutex } from "shared/net/mutex";
import { CLIENT_REMOTES, EquipCosmetic, MAX_STRING_LENGTH, RegistryOpened, SERVER_EVENT_NAMES } from "shared/net/remotes";
import { REGISTRY_REMOTES } from "shared/registry/contract";
import { FakeClock } from "./fakes/fakeClock";
import { describe, expect } from "./harness";

const USER = 2002;

describe("EquipCosmetic payloads", (it) => {
	it("accepts a known id in its own slot, and an empty id to take a slot off", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		const a = guard.check(USER, EquipCosmetic, ["beam", "beam_walkers"]);
		expect(a.verdict === "accept" && a.args[0] === "beam" && a.args[1] === "beam_walkers").toBe(true);
		clock.advance(1);
		const b = guard.check(USER, EquipCosmetic, ["banner", ""]);
		expect(b.verdict === "accept" && b.args[1] === "").toBe(true);
		clock.advance(1);
		expect(guard.check(USER, EquipCosmetic, ["banner", "banner_registry"]).verdict).toBe("accept");
	});
	it("accepts the shop's pass cosmetics in their own slots, and the dock slot (slice 11a)", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		const ok: Array<Array<unknown>> = [
			["beam", "beam_nova"],
			["dock", "dock_nebula"],
			["dock", ""],
		];
		let accepts = 0;
		for (const args of ok) {
			if (guard.check(USER, EquipCosmetic, args).verdict === "accept") accepts += 1;
			clock.advance(1);
		}
		expect(accepts).toBe(ok.size());
	});
	it("rejects a pass cosmetic in the wrong slot, and an unknown dock theme", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		const bad: Array<Array<unknown>> = [
			["dock", "beam_nova"],
			["beam", "dock_nebula"],
			["banner", "dock_void"],
			["dock", "banner_registry"],
			["dock", "dock_unknown"],
			["Dock", "dock_nebula"],
		];
		let rejects = 0;
		for (const args of bad) {
			if (guard.check(USER, EquipCosmetic, args).verdict === "reject") rejects += 1;
			clock.advance(1);
		}
		expect(rejects).toBe(bad.size());
		expect(guard.strikeCount(USER)).toBe(bad.size());
	});
	it("rejects every malformed payload and counts each as a strike", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		const bad: Array<Array<unknown>> = [
			[],
			["beam"],
			["beam", "beam_walkers", "extra"],
			["trail", "beam_walkers"],
			["beam", "banner_registry"],
			["banner", "beam_walkers"],
			["beam", "beam_unknown"],
			["beam", 3],
			[1, "beam_walkers"],
			["beam", string.rep("a", MAX_STRING_LENGTH + 1)],
			[{}, {}],
		];
		let rejects = 0;
		for (const args of bad) {
			if (guard.check(USER, EquipCosmetic, args).verdict === "reject") rejects += 1;
			clock.advance(1);
		}
		expect(rejects).toBe(bad.size());
		expect(guard.strikeCount(USER)).toBe(bad.size());
	});
	it("drops a flood silently, with no strikes", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		let accepted = 0;
		let other = 0;
		for (let i = 0; i < 500; i++) {
			const v = guard.check(USER, EquipCosmetic, ["beam", ""]).verdict;
			if (v === "accept") accepted += 1;
			else if (v !== "drop") other += 1;
			clock.advance(0.01);
		}
		expect(other).toBe(0);
		expect(accepted <= 3 + 2 * 5 + 1).toBe(true);
		expect(guard.strikeCount(USER)).toBe(0);
	});
});

describe("RegistryOpened payloads", (it) => {
	it("takes no arguments", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		expect(guard.check(USER, RegistryOpened, []).verdict).toBe("accept");
		clock.advance(2);
		expect(guard.check(USER, RegistryOpened, ["x"]).verdict).toBe("reject");
		clock.advance(2);
		expect(guard.check(USER, RegistryOpened, [1, 2]).verdict).toBe("reject");
		expect(guard.strikeCount(USER)).toBe(2);
	});
	it("drops a flood silently, with no strikes and no kick", () => {
		const clock = new FakeClock();
		const guard = new RemoteGuardState(clock);
		let kicked = false;
		for (let i = 0; i < 1000; i++) {
			if (guard.check(USER, RegistryOpened, []).verdict === "kick") kicked = true;
			clock.advance(0.001);
		}
		expect(kicked).toBe(false);
		expect(guard.strikeCount(USER)).toBe(0);
	});
});

describe("Registry remote declarations", (it) => {
	it("are declared, wait for Ready and a loaded profile, and are not economy remotes", () => {
		for (const spec of [EquipCosmetic, RegistryOpened]) {
			expect(CLIENT_REMOTES.includes(spec as never)).toBe(true);
			expect(spec.preconditions.includes("ready")).toBe(true);
			expect(spec.preconditions.includes("profileLoaded")).toBe(true);
			expect(spec.economy === true).toBe(false);
		}
		expect(SERVER_EVENT_NAMES.includes(REGISTRY_REMOTES.reward as never)).toBe(true);
	});
	it("refuse to run before the player is Ready, and never take the economy mutex", () => {
		const mutex = new EconomyMutex();
		let ran = 0;
		const notReady = dispatchRemote(EquipCosmetic, USER, (c) => c !== "ready", mutex, () => (ran += 1));
		expect(notReady).toBe("precondition");
		expect(ran).toBe(0);
		// Even while an economy call holds the mutex, an equip still runs (it moves no value).
		let inner = "";
		mutex.run(USER, () => {
			inner = dispatchRemote(EquipCosmetic, USER, () => true, mutex, () => (ran += 1));
		});
		expect(inner).toBe("ran");
		expect(ran).toBe(1);
	});
	it("every remote name is unique", () => {
		const names = new Set<string>();
		let dup = false;
		for (const spec of CLIENT_REMOTES) {
			if (names.has(spec.name)) dup = true;
			names.add(spec.name);
		}
		for (const name of SERVER_EVENT_NAMES) {
			if (names.has(name)) dup = true;
			names.add(name);
		}
		expect(dup).toBe(false);
	});
});
