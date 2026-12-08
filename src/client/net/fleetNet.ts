// Client adapter for the fleet remotes (ClaimOffline, SetLite, PerfReport, SetFadeBots, EvictBot)
// and the EvictResult answer. Like towNet, the remotes are looked up in the background and a send
// before they exist is dropped.
import { ReplicatedStorage } from "@rbxts/services";
import { EVICT_RESULT_EVENT, FLEET_REMOTES } from "shared/fleet/contract";
import { LiteSetting } from "shared/profile/schema";
import { REMOTES_FOLDER } from "shared/tow/contract";

export interface FleetNet {
	readonly claimOffline: () => void;
	readonly setLite: (mode: LiteSetting) => void;
	readonly reportPerf: (fpsBucket: string, device: string) => void;
	readonly setFadeBots: (on: boolean) => void;
	readonly evict: (uid: string) => void;
	/** Calls handler with each answer to evict. */
	readonly onEvictResult: (handler: (ok: boolean, uid: string, reason: string) => void) => void;
}

export function createFleetNet(): FleetNet {
	const remotes = new Map<string, RemoteEvent>();
	const evictHandlers = new Array<(ok: boolean, uid: string, reason: string) => void>();
	task.spawn(() => {
		const folder = ReplicatedStorage.WaitForChild(REMOTES_FOLDER, 30);
		if (!folder) return;
		task.spawn(() => {
			const result = folder.WaitForChild(EVICT_RESULT_EVENT, 30);
			if (!result || !result.IsA("RemoteEvent")) return;
			result.OnClientEvent.Connect((ok: unknown, uid: unknown, reason: unknown) => {
				if (!typeIs(ok, "boolean") || !typeIs(uid, "string")) return;
				for (const h of evictHandlers) task.spawn(h, ok, uid, typeIs(reason, "string") ? reason : "");
			});
		});
		for (const [, name] of pairs(FLEET_REMOTES)) {
			const remote = folder.WaitForChild(name, 30);
			if (remote && remote.IsA("RemoteEvent")) remotes.set(name, remote);
		}
	});
	return {
		claimOffline: () => remotes.get(FLEET_REMOTES.claimOffline)?.FireServer(),
		setLite: (mode) => remotes.get(FLEET_REMOTES.setLite)?.FireServer(mode),
		reportPerf: (fps, device) => remotes.get(FLEET_REMOTES.perfReport)?.FireServer(fps, device),
		setFadeBots: (on) => remotes.get(FLEET_REMOTES.setFadeBots)?.FireServer(on),
		evict: (uid) => remotes.get(FLEET_REMOTES.evict)?.FireServer(uid),
		onEvictResult: (handler) => {
			evictHandlers.push(handler);
		},
	};
}
