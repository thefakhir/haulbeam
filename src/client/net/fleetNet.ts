// Client adapter for the slice-2 remotes (ClaimOffline, SetLite, PerfReport). Like towNet, the
// remotes are looked up in the background and a send before they exist is dropped.
import { ReplicatedStorage } from "@rbxts/services";
import { FLEET_REMOTES } from "shared/fleet/contract";
import { LiteSetting } from "shared/profile/schema";
import { REMOTES_FOLDER } from "shared/tow/contract";

export interface FleetNet {
	readonly claimOffline: () => void;
	readonly setLite: (mode: LiteSetting) => void;
	readonly reportPerf: (fpsBucket: string, device: string) => void;
}

export function createFleetNet(): FleetNet {
	const remotes = new Map<string, RemoteEvent>();
	task.spawn(() => {
		const folder = ReplicatedStorage.WaitForChild(REMOTES_FOLDER, 30);
		if (!folder) return;
		for (const [, name] of pairs(FLEET_REMOTES)) {
			const remote = folder.WaitForChild(name, 30);
			if (remote && remote.IsA("RemoteEvent")) remotes.set(name, remote);
		}
	});
	return {
		claimOffline: () => remotes.get(FLEET_REMOTES.claimOffline)?.FireServer(),
		setLite: (mode) => remotes.get(FLEET_REMOTES.setLite)?.FireServer(mode),
		reportPerf: (fps, device) => remotes.get(FLEET_REMOTES.perfReport)?.FireServer(fps, device),
	};
}
