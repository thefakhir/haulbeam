// Logical wreck spawner. Keeps a few wrecks drifting at all times. On the server each wreck is
// only a drift spec; it is mirrored into ReplicatedStorage.WreckFeed so clients can draw it.
import { ReplicatedStorage } from "@rbxts/services";
import { WRECK_TYPES } from "shared/content/generated";
import { WRECK_ATTR, WRECK_FEED_FOLDER, writeWreckSpec } from "shared/tow/contract";
import { DOCK_RING_SPAWN } from "shared/towserver/rules";
import { WreckEntry, WreckTable } from "shared/towserver/wreckTable";
import { serverClock } from "../serverClock";

/** Wrecks drifting at once in slice 1. */
const TARGET_WRECKS = 4;
/** Seconds between spawns while under the target. */
const SPAWN_INTERVAL = 6;
/** The one wreck type of slice 1. */
const WRECK_TYPE = WRECK_TYPES.hull_fragment;

let wreckTable: WreckTable | undefined;
let feed: Folder | undefined;

export function wrecks(): WreckTable {
	if (!wreckTable) error("Spawn.start has not run");
	return wreckTable;
}

function feedEntry(id: string): Configuration | undefined {
	const node = feed?.FindFirstChild(id);
	return node && node.IsA("Configuration") ? node : undefined;
}

function publish(entry: WreckEntry): void {
	const node = new Instance("Configuration");
	node.Name = entry.id;
	const s = WRECK_TYPE.sizeStuds;
	writeWreckSpec(node, entry.spec, new Vector3(s.x, s.y, s.z), WRECK_TYPE.colorHex);
	node.Parent = feed;
}

/** Marks a wreck as towed by a player (userId) or drifting again (undefined). */
export function setTowedBy(id: string, userId: number | undefined): void {
	const entry = wrecks().get(id);
	if (entry) entry.towedBy = userId;
	feedEntry(id)?.SetAttribute(WRECK_ATTR.towedBy, userId ?? 0);
}

/** Removes a wreck for good (docked). */
export function removeWreck(id: string): void {
	wrecks().remove(id);
	feedEntry(id)?.Destroy();
}

export function start(): void {
	// Random per server; drift paths only need to agree between this server and its clients.
	wreckTable = new WreckTable(new Random().NextInteger(1, 2147483646), serverClock, DOCK_RING_SPAWN, {
		amplitude: WRECK_TYPE.driftAmplitudeStuds,
		period: WRECK_TYPE.driftPeriodSeconds,
	});
	feed = new Instance("Folder");
	feed.Name = WRECK_FEED_FOLDER;
	feed.Parent = ReplicatedStorage;

	task.spawn(() => {
		for (;;) {
			for (const id of wrecks().removeExpired()) feedEntry(id)?.Destroy();
			if (wrecks().count() < TARGET_WRECKS) publish(wrecks().spawn());
			task.wait(SPAWN_INTERVAL);
		}
	});
}
