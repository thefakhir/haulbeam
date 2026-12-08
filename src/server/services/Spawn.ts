// Logical wreck spawners, one per zone (slice 5). Each keeps a few wrecks drifting in its zone,
// with the zone's own spawn area, count, interval and wreck-type mix (content/zones.json5). On
// the server each wreck is only a drift spec; it is mirrored into ReplicatedStorage.WreckFeed so
// clients can draw it. The tables share one id counter, so wreck ids ("w1", "w2", ...) are
// unique across zones; the zone of each wreck is kept here for analytics and the roll.
import { ReplicatedStorage } from "@rbxts/services";
import { WRECK_TYPES, WRECK_TYPE_IDS, WreckType, WreckTypeId } from "shared/content/generated";
import { ZoneId } from "shared/content/generatedZones";
import { WRECK_ATTR, WRECK_FEED_FOLDER, writeDriftSpec, writeWreckSpec } from "shared/tow/contract";
import { Vec3 } from "shared/tow/vec";
import { WreckEntry, WreckSpawnType, WreckTable } from "shared/towserver/wreckTable";
import { ZoneSpawnerConfig, spawnerConfigFor, spawnerConfigs } from "shared/zones/spawn";
import { serverClock } from "../serverClock";
import * as Collection from "./Collection";

/** The type used when an entry has none (never, once types are passed to the table). */
const DEFAULT_TYPE = WRECK_TYPES.hull_fragment;

/** A wreck type's drift look, from content. */
function lookOf(t: WreckType): WreckSpawnType["look"] {
	return { amplitude: t.driftAmplitudeStuds, period: t.driftPeriodSeconds };
}

/** Every wreck type with its slice 3 spawn weight and drift look, in content order. */
export const SPAWN_TYPES: ReadonlyArray<WreckSpawnType> = WRECK_TYPE_IDS.map((id) => {
	const t = WRECK_TYPES[id];
	return { id, weightBp: t.spawnWeightBp, look: lookOf(t) };
});

/** A zone's wreck mix as WreckTable spawn types. Unknown type ids (content checks them) are skipped. */
export function spawnTypesFor(config: ZoneSpawnerConfig): Array<WreckSpawnType> {
	const out = new Array<WreckSpawnType>();
	for (const w of config.wrecks) {
		const t = WRECK_TYPES[w.id as WreckTypeId] as WreckType | undefined;
		if (t !== undefined) out.push({ id: w.id, weightBp: w.weightBp, look: lookOf(t) });
	}
	return out;
}

/** The wreck type of an entry. */
export function typeOf(entry: WreckEntry): WreckType {
	const id = entry.typeId as WreckTypeId | undefined;
	return (id !== undefined ? WRECK_TYPES[id] : undefined) ?? DEFAULT_TYPE;
}

/** What the tow and dock code need from the spawners: a wreck by id, wherever it drifts. */
export interface WreckSource {
	get(id: string): WreckEntry | undefined;
	positionOf(entry: WreckEntry): Vec3;
}

interface ZoneSpawner {
	readonly config: ZoneSpawnerConfig;
	readonly table: WreckTable;
	nextSpawnAt: number;
}

const spawners = new Array<ZoneSpawner>();
/** Wreck id -> the spawner (zone) that owns it. */
const owner = new Map<string, ZoneSpawner>();
/**
 * The first-session guide's scripted wrecks (slice 8): their own Dock Ring table, which never
 * spawns on its own (target 0), so they never count against the zone's drifting wrecks.
 */
let scripted: ZoneSpawner | undefined;
/** Wreck id -> the only userId that may tow it. */
const reservations = new Map<string, number>();
let started = false;
let feed: Folder | undefined;
let idCounter = 0;

const source: WreckSource = {
	get(id) {
		return owner.get(id)?.table.get(id);
	},
	positionOf(entry) {
		const s = owner.get(entry.id);
		if (!s) error(`Spawn: wreck ${entry.id} has no zone`);
		return s.table.positionOf(entry);
	},
};

export function wrecks(): WreckSource {
	if (!started) error("Spawn.start has not run");
	return source;
}

/** The zone a wreck drifts in, or undefined for an unknown id. */
export function zoneOfWreck(id: string): ZoneId | undefined {
	return owner.get(id)?.config.zone;
}

/** Wrecks drifting now in one zone (the smoke test reads it). */
export function countIn(zone: ZoneId): number {
	for (const s of spawners) if (s.config.zone === zone) return s.table.count();
	return 0;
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
	const entry = source.get(id);
	if (entry) entry.towedBy = userId;
	feedEntry(id)?.SetAttribute(WRECK_ATTR.towedBy, userId ?? 0);
}

/**
 * A towed wreck was dropped at `at`: it hovers there from now on, for its owner and everyone
 * else, instead of going back to its old drift path (WreckTable.rehome, which also sets the
 * expiry). Call while it is still marked as towed, so clients never draw the old path.
 */
export function rehomeWreck(id: string, at: Vec3): void {
	const entry = owner.get(id)?.table.rehome(id, at);
	const node = feedEntry(id);
	if (entry && node) writeDriftSpec(node, entry.spec);
}

/** Removes a wreck for good (docked). */
export function removeWreck(id: string): void {
	owner.get(id)?.table.remove(id);
	owner.delete(id);
	reservations.delete(id);
	feedEntry(id)?.Destroy();
}

/** The userId a wreck is held for (a scripted wreck), or undefined for a wreck anyone may tow. */
export function reservedFor(id: string): number | undefined {
	return reservations.get(id);
}

/** True while a player tows the wreck. */
export function isTowed(id: string): boolean {
	return source.get(id)?.towedBy !== undefined;
}

/** True while the wreck exists in a spawner table. */
export function exists(id: string): boolean {
	return source.get(id) !== undefined;
}

/**
 * Adds a scripted wreck held for one player: it glides along `path`, then hovers, and expires
 * after `lifetime` seconds untowed. Rolled like any wreck (the dock may replace the roll with the
 * guide's scripted catch). `sway` replaces the wreck type's sway amplitude when given. Returns its id.
 */
export function spawnScripted(
	path: { readonly from: Vec3; readonly to: Vec3; readonly travelSeconds: number },
	typeId: WreckTypeId,
	lifetime: number,
	userId: number,
	sway?: number,
): string {
	const s = scripted;
	if (!s) error("Spawn.start has not run");
	const look = lookOf(WRECK_TYPES[typeId]);
	const entry = s.table.place(path, typeId, sway !== undefined ? { ...look, amplitude: sway } : look, lifetime);
	owner.set(entry.id, s);
	reservations.set(entry.id, userId);
	Collection.rollAtSpawn(entry.id, s.config.zone, serverClock.now());
	publish(entry);
	feedEntry(entry.id)?.SetAttribute(WRECK_ATTR.reservedFor, userId);
	return entry.id;
}

/** One spawner step: drop expired wrecks, then spawn one if the zone is under its target. */
function step(s: ZoneSpawner): void {
	for (const id of s.table.removeExpired()) {
		owner.delete(id);
		reservations.delete(id);
		Collection.discardRoll(id);
		feedEntry(id)?.Destroy();
	}
	if (s.table.count() < s.config.targetWrecks) {
		const entry = s.table.spawn();
		owner.set(entry.id, s);
		// The roll is fixed now, from the zone's bot table, and stays on the server until the
		// wreck docks or expires.
		Collection.rollAtSpawn(entry.id, s.config.zone, serverClock.now());
		publish(entry);
	}
}

export function start(): void {
	// Random per server; drift paths only need to agree between this server and its clients.
	const random = new Random();
	const nextId = () => {
		idCounter += 1;
		return `w${idCounter}`;
	};
	for (const config of spawnerConfigs()) {
		const types = spawnTypesFor(config);
		const wreckTable = new WreckTable(
			random.NextInteger(1, 2147483646),
			serverClock,
			config.rules,
			types[0]?.look ?? lookOf(DEFAULT_TYPE),
			types,
			nextId,
		);
		spawners.push({ config, table: wreckTable, nextSpawnAt: 0 });
	}
	// After the zone spawners, so countIn and the smoke test find the zone's own table first.
	const scriptedConfig = { ...spawnerConfigFor("dock_ring"), targetWrecks: 0, intervalSeconds: 1 };
	scripted = {
		config: scriptedConfig,
		table: new WreckTable(random.NextInteger(1, 2147483646), serverClock, scriptedConfig.rules, lookOf(DEFAULT_TYPE), [], nextId),
		nextSpawnAt: 0,
	};
	spawners.push(scripted);
	started = true;
	feed = new Instance("Folder");
	feed.Name = WRECK_FEED_FOLDER;
	feed.Parent = ReplicatedStorage;

	task.spawn(() => {
		for (;;) {
			const now = serverClock.now();
			for (const s of spawners) {
				if (now < s.nextSpawnAt) continue;
				s.nextSpawnAt = now + s.config.intervalSeconds;
				step(s);
			}
			task.wait(1);
		}
	});
}
