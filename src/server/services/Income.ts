// Live dock income: once a second, every loaded player's bots on pads earn Scrap through the
// ledger (source "tow_income"). The part below one Scrap is carried in memory between ticks.
import { Players } from "@rbxts/services";
import { mintScrap } from "@haulbeam/ledger";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { ECONOMY } from "shared/content/generated";
import { SOURCE_INCOME, accrue, dockRateBp } from "shared/economy/income";
import { serverClock } from "../serverClock";
import * as Profile from "./Profile";

const TICK_SECONDS = 1;

interface IncomeState {
	carryBp: number;
	last: number;
}

const states = new Map<number, IncomeState>();

/** Forgets the carried fraction (used by /resetme). */
export function reset(player: Player): void {
	states.delete(player.UserId);
}

function tick(): void {
	const now = serverClock.now();
	for (const player of Players.GetPlayers()) {
		const session = Profile.sessionOf(player);
		if (!session) continue;
		let state = states.get(player.UserId);
		if (!state) {
			state = { carryBp: 0, last: now };
			states.set(player.UserId, state);
			continue;
		}
		const data = session.data();
		const step = accrue(state.carryBp, dockRateBp(data, ECONOMY), now - state.last);
		state.last = now;
		state.carryBp = step.carryBp;
		if (step.scrap > 0 && mintScrap(data, SOURCE_INCOME, step.scrap)) {
			player.SetAttribute(PLAYER_ATTR.scrap, data.scrap);
		}
	}
}

export function start(): void {
	Players.PlayerRemoving.Connect(reset);
	task.spawn(() => {
		for (;;) {
			task.wait(TICK_SECONDS);
			const [ok, err] = pcall(tick);
			if (!ok) warn(`[Haulbeam] income tick failed: ${tostring(err)}`);
		}
	});
}
