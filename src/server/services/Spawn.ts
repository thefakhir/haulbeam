// Logical wreck spawner. Keeps a few wrecks drifting at all times. On the server each wreck is
// only a drift spec; it is mirrored into ReplicatedStorage.WreckFeed so clients can draw it.
import { ReplicatedStorage } from "@rbxts/services";
import { WRECK_TYPES, WRECK_TYPE_IDS, WreckType, WreckTypeId } from "shared/content/generated";
import { WRECK_ATTR, WRECK_FEED_FOLDER, writeWreckSpec } from "shared/tow/contract";
import { DOCK_RING_SPAWN } from "shared/towserver/rules";
import { WreckEntry, WreckSpawnType, WreckTable } from "shared/towserver/wreckTable";
import { serverClock } from "../serverClock";
import * as Collection from "./Collection";

/** Wrecks drifting at once. */
const TARGET_WRECKS = 5;
/** Seconds between spawns while under the target. */
const SPAWN_INTERVAL = 6;
/** The type used when an entry has none (never, once types are passed to the table). */
const DEFAULT_TYPE = WRECK_TYPES.hull_fragment;

/** Every wreck type with its spawn weight and drift look, in content order. */
export const SPAWN_TYPES: ReadonlyArray<WreckSpawnType> = WRECK_TYPE_IDS.map((id) => {
	const t = WRECK_TYPES[id];
	return { id, weightBp: t.spawnWeightBp, look: { amplitude: t.driftAmplitudeStuds, period: t.driftPeriodSeconds } };
});

/** The wreck type of an entry. */
export function typeOf(entry: WreckEntry): WreckType {
	const id = entry.typeId as WreckTypeId | undefined;
	return (id !== undefined ? WRECK_TYPES[id] : undefined) ?? DEFAULT_TYPE;
}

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
	const wreckType = typeOf(entry);
	const s = wreckType.sizeStuds;
	writeWreckSpec(node, entry.spec, new Vector3(s.x, s.y, s.z), wreckType.colorHex, wreckType.id);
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
	wreckTable = new WreckTable(
		new Random().NextInteger(1, 2147483646),
		serverClock,
		DOCK_RING_SPAWN,
		{ amplitude: DEFAULT_TYPE.driftAmplitudeStuds, period: DEFAULT_TYPE.driftPeriodSeconds },
		SPAWN_TYPES,
	);
	feed = new Instance("Folder");
	feed.Name = WRECK_FEED_FOLDER;
	feed.Parent = ReplicatedStorage;

	task.spawn(() => {
		for (;;) {
			for (const id of wrecks().removeExpired()) {
				Collection.discardRoll(id);
				feedEntry(id)?.Destroy();
			}
			if (wrecks().count() < TARGET_WRECKS) {
				const entry = wrecks().spawn();
				// The roll is fixed now and stays on the server until the wreck docks or expires.
				Collection.rollAtSpawn(entry.id, "dock_ring", serverClock.now());
				publish(entry);
			}
			task.wait(SPAWN_INTERVAL);
		}
	});
}
