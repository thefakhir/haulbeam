// A walk through the first half hour of one player's economy, used to check the zone gates, fees
// and Relay Pad prices against the rest of the content (income, upgrade costs, Beam Power gains).
// Node only; tests/node/zones.test.ts runs it. Expected values, not random rolls.
//
// The player it models (every number here is an ASSUMPTION about play, not a rule of the game):
// - docks one wreck every towSeconds in a zone with a dock or an owned Relay Pad nearby; without
//   a pad it tows each wreck back to the home dock, which adds the extra distance from the zone's
//   rest area to the Dock Ring's, towed out at towSpeed and walked back at walkSpeed (haulSeconds);
// - each docked wreck reboots into a bot worth the average rate of the rarity, size and variant
//   tables; bots fill the pads, the rest wait in storage;
// - gains the Beam Power of each tow's mass band (the zone's wreck mix), plus capacitorPerMinute
//   from the Capacitor Rig;
// - buys, in this order, whenever it can: the cheapest remaining upgrade level of the first
//   `upgradeLevels` of each beam upgrade and the first `padLevels` Dock Pads levels; then each
//   zone's gate and its Relay Pad, zone by zone. A zone's towing starts when its gate opens.
import type { Content } from "../tools/schema/content";
import type { ZonesContent } from "../tools/schema/zones";

export interface PlayerModel {
	readonly towSeconds: number;
	/** Studs per second while towing home (content tow speed, before upgrades). */
	readonly towSpeed: number;
	/** Studs per second walking back out (Roblox's default WalkSpeed). */
	readonly walkSpeed: number;
	readonly capacitorPerMinute: number;
	readonly upgradeLevels: number;
	readonly padLevels: number;
	readonly maxSeconds: number;
}

export const TYPICAL_PLAYER: PlayerModel = {
	towSeconds: 30,
	towSpeed: 14,
	walkSpeed: 16,
	capacitorPerMinute: 5,
	upgradeLevels: 3,
	padLevels: 2,
	maxSeconds: 3 * 3600,
};

/** When each purchase happened, in seconds from the first second of play. */
export interface EconomyWalk {
	readonly unlockAt: Readonly<Record<string, number>>;
	readonly relayAt: Readonly<Record<string, number>>;
	/** Scrap per second of one average bot. */
	readonly averageBotRate: number;
}

interface Purchase {
	readonly kind: "upgrade" | "gate" | "relay";
	readonly zone?: string;
	readonly cost: number;
	readonly beamPower: number;
	readonly pads?: number;
}

/** Average Scrap per second of one bot: base by rarity x size x variant, each by its weights. */
export function averageBotRate(content: Content): number {
	const base = content.economy.baseByRarity as Record<string, number>;
	let rarity = 0;
	for (const r of content.rarities.rarities) rarity += (r.weight / 10000) * (base[r.id] ?? 0);
	let size = 0;
	for (const s of content.sizes.sizes) size += (s.weight / 10000) * (s.multiplierBp / 10000);
	let variant = 0;
	for (const v of content.variants.variants) variant += (v.weight / 10000) * (v.multiplierBp / 10000);
	return rarity * size * variant;
}

/** Beam Power one tow earns on average in a zone, from its wreck mix and the mass bands. */
export function averageTowGain(content: Content, zones: ZonesContent, zoneId: string): number {
	const zone = zones.zones.find((z) => z.id === zoneId);
	if (zone === undefined) throw new Error(`no zone ${zoneId}`);
	let gain = 0;
	for (const entry of zone.wrecks) {
		const wreck = content.wrecks.wrecks.find((w) => w.id === entry.type);
		if (wreck === undefined) throw new Error(`no wreck type ${entry.type}`);
		const band = content.training.massBands.find((b) => wreck.mass <= b.maxMass) ?? content.training.massBands.at(-1);
		gain += (entry.weight / 10000) * (band?.beamPowerGain ?? 0);
	}
	return gain;
}

/** World z of a zone's rest area (the zones run in a row along +Z). */
function restZ(zones: ZonesContent, zoneId: string): number {
	const zone = zones.zones.find((z) => z.id === zoneId);
	if (zone === undefined) throw new Error(`no zone ${zoneId}`);
	return zone.layout.origin.z + zone.layout.spawn.restCentre.z;
}

/** Seconds per wreck in a zone without a Relay Pad: the tow, plus the trip to the home dock and back. */
export function haulSeconds(zones: ZonesContent, zoneId: string, player: PlayerModel = TYPICAL_PLAYER): number {
	const start = zones.zones[0]?.id ?? zoneId;
	const extra = Math.abs(restZ(zones, zoneId) - restZ(zones, start));
	return player.towSeconds + extra / player.towSpeed + extra / player.walkSpeed;
}

export function walkEconomy(content: Content, zones: ZonesContent, player: PlayerModel = TYPICAL_PLAYER): EconomyWalk {
	const rate = averageBotRate(content);
	const queue: Purchase[] = [];
	const upgradeLevels: Purchase[] = [];
	for (const upgrade of content.upgrades.upgrades) {
		const levels = upgrade.id === "pad_slots" ? player.padLevels : player.upgradeLevels;
		upgrade.levels.slice(0, levels).forEach((level) => {
			upgradeLevels.push({
				kind: "upgrade",
				cost: level.cost,
				beamPower: 0,
				pads: upgrade.id === "pad_slots" ? level.value : undefined,
			});
		});
	}
	upgradeLevels.sort((a, b) => a.cost - b.cost);
	queue.push(...upgradeLevels);
	for (const zone of zones.zones) {
		if (zone.gate.requires !== null) {
			queue.push({ kind: "gate", zone: zone.id, cost: zone.gate.fee, beamPower: zone.gate.beamPower });
		}
		queue.push({ kind: "relay", zone: zone.id, cost: zone.relayPadPrice, beamPower: 0 });
	}
	// The start zone's Relay Pad saves little (the dock is near): the modelled player skips it.
	const startZone = zones.zones[0]?.id;
	const plan = queue.filter((p) => !(p.kind === "relay" && p.zone === startZone));

	const unlockAt: Record<string, number> = {};
	const relayAt: Record<string, number> = {};
	let zone = startZone ?? "";
	let relayHere = true; // the home dock serves the start zone
	let scrap = 0;
	let beamPower = 0;
	let bots = 0;
	let pads = content.dock.padCount;
	let nextTow = player.towSeconds;
	for (let t = 1; t <= player.maxSeconds && plan.length > 0; t++) {
		scrap += Math.min(bots, pads) * rate;
		beamPower += player.capacitorPerMinute / 60;
		if (t >= nextTow) {
			bots += 1;
			beamPower += averageTowGain(content, zones, zone);
			nextTow = t + (relayHere ? player.towSeconds : haulSeconds(zones, zone, player));
		}
		for (;;) {
			const next = plan[0];
			if (next === undefined || scrap < next.cost || beamPower < next.beamPower) break;
			plan.shift();
			scrap -= next.cost;
			if (next.pads !== undefined) pads = Math.max(pads, next.pads);
			if (next.kind === "gate" && next.zone !== undefined) {
				unlockAt[next.zone] = t;
				zone = next.zone;
				relayHere = false;
			}
			if (next.kind === "relay" && next.zone !== undefined) {
				relayAt[next.zone] = t;
				if (next.zone === zone) relayHere = true;
			}
		}
	}
	return { unlockAt, relayAt, averageBotRate: rate };
}
