// View models for the zone UI: what the gate panel and the Relay Pad markers show, built from
// content and the player's state. The client components (src/client/ui/ZoneGatePanel.ts and
// RelayPadMarkers.ts) only draw these, so all the wording and rules are tested here in Lune.
// Pure: no Roblox services.

import { ZONE_IDS, ZONES, ZoneId } from "shared/content/generatedZones";
import { BayVolume } from "shared/towserver/rules";
import { GateRejectReason, checkGate } from "./gate";
import { relayPadBay } from "./layout";
import { planRelayPurchase } from "./relay";
import { ZonePlayerState, hasRelay, hasZone } from "./state";

/** Whole numbers with thousands separators: 30000 -> "30,000". */
export function formatWhole(n: number): string {
	const whole = math.floor(math.max(0, n));
	let digits = string.format("%d", whole);
	let out = "";
	while (digits.size() > 3) {
		out = `,${digits.sub(-3)}${out}`;
		digits = digits.sub(1, -4);
	}
	return `${digits}${out}`;
}

export type RequirementKind = "previous" | "beam_power" | "fee";

export interface RequirementLine {
	readonly kind: RequirementKind;
	readonly met: boolean;
	readonly text: string;
}

export type GateStatus = "open" | "unlockable" | "locked";

export interface GateView {
	readonly zone: ZoneId;
	readonly title: string;
	readonly status: GateStatus;
	readonly lines: ReadonlyArray<RequirementLine>;
	/** 0..1: how close the player is, the lower of the Beam Power and Scrap fractions. */
	readonly progress: number;
	readonly buttonLabel: string;
	readonly buttonEnabled: boolean;
	/** The first unmet requirement, when locked. */
	readonly reason?: GateRejectReason;
}

function fraction(have: number, need: number): number {
	return need <= 0 ? 1 : math.clamp(have / need, 0, 1);
}

/** The gate panel for one zone. */
export function gateView(state: ZonePlayerState, zone: ZoneId): GateView {
	const def = ZONES[zone];
	const gate = def.gate;
	const title = def.displayName;
	if (hasZone(state, zone)) {
		return { zone, title, status: "open", lines: [], progress: 1, buttonLabel: "Open", buttonEnabled: false };
	}
	const lines = new Array<RequirementLine>();
	if (gate.requires !== undefined) {
		lines.push({
			kind: "previous",
			met: hasZone(state, gate.requires),
			text: `Unlock ${ZONES[gate.requires].displayName} first`,
		});
	}
	lines.push({
		kind: "beam_power",
		met: state.beamPower >= gate.beamPower,
		text: `Beam Power ${formatWhole(state.beamPower)} / ${formatWhole(gate.beamPower)}`,
	});
	lines.push({
		kind: "fee",
		met: state.scrap >= gate.fee,
		text: `Fee ${formatWhole(gate.fee)} Scrap (you have ${formatWhole(state.scrap)})`,
	});
	const verdict = checkGate(state, zone);
	const progress = math.min(fraction(state.beamPower, gate.beamPower), fraction(state.scrap, gate.fee));
	if (verdict.ok) {
		return {
			zone,
			title,
			status: "unlockable",
			lines,
			progress,
			buttonLabel: `Unlock for ${formatWhole(gate.fee)}`,
			buttonEnabled: true,
		};
	}
	return {
		zone,
		title,
		status: "locked",
		lines,
		progress,
		buttonLabel: "Locked",
		buttonEnabled: false,
		reason: verdict.reason,
	};
}

/** Gate panels for every gated zone (the starting zone has no gate), in unlock order. */
export function gateViews(state: ZonePlayerState): Array<GateView> {
	const out = new Array<GateView>();
	for (const id of ZONE_IDS) {
		if (ZONES[id].gate.volume !== undefined) out.push(gateView(state, id));
	}
	return out;
}

export type RelayPadStatus = "owned" | "for_sale" | "too_expensive" | "zone_locked";

export interface RelayPadView {
	readonly zone: ZoneId;
	readonly status: RelayPadStatus;
	readonly title: string;
	readonly caption: string;
	readonly buttonLabel: string;
	readonly buttonEnabled: boolean;
	/** Where the pad goes, in world space: the marker is drawn on this box. */
	readonly bay: BayVolume;
}

/** The Relay Pad marker for one zone. */
export function relayPadView(state: ZonePlayerState, zone: ZoneId): RelayPadView {
	const def = ZONES[zone];
	const price = formatWhole(def.relayPadPrice);
	const base = { zone, title: `${def.displayName} Relay Pad`, bay: relayPadBay(zone) };
	if (hasRelay(state, zone)) {
		return { ...base, status: "owned", caption: "Tow wrecks here to dock them", buttonLabel: "Owned", buttonEnabled: false };
	}
	const plan = planRelayPurchase(state, zone);
	if (plan.kind === "charge") {
		return { ...base, status: "for_sale", caption: `${price} Scrap`, buttonLabel: `Buy for ${price}`, buttonEnabled: true };
	}
	if (plan.kind === "rejected" && plan.reason === "scrap_low") {
		return {
			...base,
			status: "too_expensive",
			caption: `${price} Scrap (you have ${formatWhole(state.scrap)})`,
			buttonLabel: `Need ${price}`,
			buttonEnabled: false,
		};
	}
	return {
		...base,
		status: "zone_locked",
		caption: `Unlock ${def.displayName} first`,
		buttonLabel: "Locked",
		buttonEnabled: false,
	};
}

/** Relay Pad markers for every zone, in unlock order. */
export function relayPadViews(state: ZonePlayerState): Array<RelayPadView> {
	const out = new Array<RelayPadView>();
	for (const id of ZONE_IDS) out.push(relayPadView(state, id));
	return out;
}
