// Weather service (slice 6). The weather itself needs no server: every server and client computes
// it from the UTC clock (shared/weather/schedule.ts), and spawn rolls read it through the weather
// roll-table source (Collection). This service only:
// - logs weather_present once per player per weather window (players present when it starts,
//   and players who join while it holds), after their profile has loaded and Ready is set;
// - mirrors the weather in force onto Workspace attributes (WeatherId, WeatherEndsAt) for the
//   smoke test and for debugging. Clients do not depend on them.
import { Players, Workspace } from "@rbxts/services";
import { ATTR_READY } from "shared/tow/contract";
import { windowKey, weatherAt } from "shared/weather/schedule";
import { WEATHER_ATTR } from "shared/weather/contract";
import { serverClock } from "../serverClock";
import { logWeatherPresent } from "./Analytics";

const TICK_SECONDS = 1;

/** userId -> the window key last logged for that player. */
const loggedWindow = new Map<number, string>();
let started = false;

function tick(): void {
	const now = weatherAt(serverClock.now());
	Workspace.SetAttribute(WEATHER_ATTR.id, now.active);
	Workspace.SetAttribute(WEATHER_ATTR.endsAt, now.active === "clear" ? 0 : now.slot.windowEnd);
	const key = windowKey(now);
	if (key === undefined) return;
	for (const player of Players.GetPlayers()) {
		if (player.GetAttribute(ATTR_READY) !== true) continue;
		if (loggedWindow.get(player.UserId) === key) continue;
		loggedWindow.set(player.UserId, key);
		logWeatherPresent(player, now.active);
	}
}

export function start(): void {
	if (started) return;
	started = true;
	Players.PlayerRemoving.Connect((player) => loggedWindow.delete(player.UserId));
	task.spawn(() => {
		for (;;) {
			const [ok, err] = pcall(tick);
			if (!ok) warn(`[Haulbeam] weather tick failed: ${tostring(err)}`);
			task.wait(TICK_SECONDS);
		}
	});
}
