// BOLT-9's time on today's Daily Derelict course, as the server publishes it on Workspace
// (shared/daily/contract DAILY_WORLD_ATTR). The airlock sign and the guide quote it.
import { Workspace } from "@rbxts/services";
import { DAILY_WORLD_ATTR } from "shared/daily/contract";
import { utcDateKey } from "shared/daily/date";

/** His time in ms, once the server has published it for today's UTC date; else undefined. */
export function todaysBoltMs(): number | undefined {
	const ms = Workspace.GetAttribute(DAILY_WORLD_ATTR.boltMs);
	const date = Workspace.GetAttribute(DAILY_WORLD_ATTR.boltDate);
	if (!typeIs(ms, "number") || date !== utcDateKey(Workspace.GetServerTimeNow())) return undefined;
	return ms;
}
