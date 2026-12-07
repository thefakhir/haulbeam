// Daily Derelict client (slice 14): wires the remotes to DailyLocalWorld (this runner's crates,
// gates, bridges and lasers), DailyInput (cell intents, grab and place) and the HUD.
import { HttpService } from "@rbxts/services";
import { decodeCourseSpec } from "@haulbeam/seeded-chunk-grid";
import { RunResult, RunSnapshot, StartPayload } from "shared/daily/contract";
import { startDailyInput } from "./controllers/DailyInput";
import { createDailyLocalWorld } from "./controllers/DailyLocalWorld";
import { createDailyNet } from "./net/dailyNet";
import { createDailyHud } from "./ui/DailyHud";

export function startDailyClient(): void {
	const net = createDailyNet();
	const world = createDailyLocalWorld();
	const input = startDailyInput(net, world);
	const hud = createDailyHud(
		() => net.send("reset", 0, 0),
		() => net.send("leave", 0, 0),
	);
	net.onEvent((kind, payload) => {
		if (kind === "start") {
			const p = payload as StartPayload;
			if (!typeIs(p, "table") || !typeIs(p.json, "string") || !typeIs(p.slot, "number")) return;
			const [ok, raw] = pcall(() => HttpService.JSONDecode(p.json));
			const decoded = ok ? decodeCourseSpec(raw) : undefined;
			if (!decoded || !decoded.ok) {
				warn("[Haulbeam] the Daily Derelict course did not decode on the client");
				return;
			}
			world.load(decoded.spec, p.slot);
			input.begin(p.slot);
			hud.begin(decoded.spec, p.practice === true);
		} else if (kind === "state") {
			const s = payload as RunSnapshot;
			if (!typeIs(s, "table")) return;
			world.apply(s);
			input.apply(s);
			hud.apply(s);
		} else if (kind === "finish") {
			const r = payload as RunResult;
			if (typeIs(r, "table")) hud.finish(r);
			input.end();
		} else if (kind === "ended") {
			input.end();
			world.clear();
			hud.end();
		}
	});
}
