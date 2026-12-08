// Training (slice 3): the Capacitor Rig and the upgrades shop.
// - Capacitor: the client says "press" and "release"; the server stamps each with its own clock
//   when it arrives, grades the hold (shared/training/capacitor) and adds Beam Power, within the
//   per-minute cap. A press counts only at the rig. The cap window is saved in the profile, so a
//   rejoin or a server hop starts from it rather than from an empty window.
// - BuyUpgrade: the client names the upgrade; the server reads the cost from content and burns it
//   through the ledger (sink "upgrade") under the per-player economy mutex.
import { Players } from "@rbxts/services";
import { CAPACITOR, UpgradeId } from "shared/content/generated";
import { BuyUpgrade, Capacitor } from "shared/net/remotes";
import { distance } from "shared/tow/vec";
import { CapacitorCharge } from "shared/training/capacitor";
import { CapacitorAction, TRAINING_REMOTES } from "shared/training/contract";
import { buyUpgrade } from "shared/training/upgrades";
import { CAPACITOR_RIG_POSITION } from "shared/towserver/rules";
import { serverClock } from "../serverClock";
import { logFunnel } from "./Analytics";
import * as Fleet from "./Fleet";
import * as Profile from "./Profile";
import { onClientRemote, remoteEvent } from "./RemoteGuard";
import { rootPosition } from "./Tow";
import * as Tutorial from "./Tutorial";

/** userId -> charge state at the rig. */
const charges = new Map<number, CapacitorCharge>();

/** Wall-clock Unix seconds, with milliseconds (the saved cap window uses it). */
function nowUnix(): number {
	return DateTime.now().UnixTimestampMillis / 1000;
}

/** The player's charge; a new one starts from the cap window saved in the profile. */
function chargeOf(player: Player): CapacitorCharge {
	let charge = charges.get(player.UserId);
	if (!charge) {
		charge = new CapacitorCharge(CAPACITOR);
		charge.seed(Profile.sessionOf(player)?.data().capacitor?.gains, serverClock.now(), nowUnix());
		charges.set(player.UserId, charge);
	}
	return charge;
}

/** True when the character stands within the rig's range (measured to the rig's centre line). */
export function atRig(player: Player): boolean {
	const root = rootPosition(player);
	if (root === undefined) return false;
	const p = CAPACITOR_RIG_POSITION;
	return distance({ x: root.x, y: p.y, z: root.z }, p) <= CAPACITOR.rangeStuds;
}

function handleCapacitor(player: Player, action: CapacitorAction): void {
	const now = serverClock.now();
	const charge = chargeOf(player);
	if (action === "press") {
		if (atRig(player)) charge.press(now);
		return;
	}
	const result = charge.release(now);
	const session = Profile.sessionOf(player);
	if (result === undefined || !session) return;
	if (result.gain > 0) {
		const data = session.data();
		data.beamPower += result.gain;
		// Saved with each gain (not at leave), so the window is in the profile whenever it saves.
		data.capacitor = { gains: charge.saved(now, nowUnix()) };
		Profile.publishAttributes(player);
		Tutorial.advance(player, "charged");
	}
	logFunnel(player, "capacitor_used");
	remoteEvent(TRAINING_REMOTES.capacitorResult)?.FireClient(player, result.grade, result.gain);
}

function handleBuy(player: Player, id: UpgradeId): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	// The first-session guide may price the first level (Tutorial.costOf); the server decides.
	const result = buyUpgrade(session.data(), id, Tutorial.costOf(player, id));
	if (result.ok) {
		logFunnel(player, "first_upgrade");
		Tutorial.advance(player, "upgraded");
		if (id === "pad_slots") Fleet.onPadsChanged(player);
		Profile.publishAttributes(player);
	}
	remoteEvent(TRAINING_REMOTES.upgradeResult)?.FireClient(player, id, result.ok, result.ok ? "" : result.reason);
}

export function start(): void {
	onClientRemote(Capacitor, (player, [action]) => handleCapacitor(player, action));
	onClientRemote(BuyUpgrade, (player, [id]) => handleBuy(player, id));
	Players.PlayerRemoving.Connect((player) => charges.delete(player.UserId));
}
