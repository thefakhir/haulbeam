// The Salvage Drive on the server (slice 12). One meter per server counts docked tows that the
// dock-claim checks accepted (Dock.ts calls onTowDocked); no client message adds to it. When the
// meter fills, a 5-minute Bonus Storm starts for everyone here, the contributors' names go up on
// the beacon, and each contributor still in the server gets Scrap through the ledger (source
// "drive"). The rules live in shared/drive (pure); this file wires them to players, profiles and
// the replicated attributes.
//
// Not wired yet: nothing calls stormRollTable() or mutationOddsBp(). The mutation roll comes with
// slice 6; once this branch sits on it, the spawn roll passes each table it rolls through
// stormRollTable(), and the odds viewer shows the storm tables while a storm runs. Until then a
// storm changes no odds, and the HUD does not claim that it does.
import { Players, ReplicatedStorage, Workspace } from "@rbxts/services";
import { mintScrap } from "@haulbeam/ledger";
import { ECONOMY } from "shared/content/generated";
import { DRIVE } from "shared/content/generatedDrive";
import { BEACON_ASSET, BEACON_NAME, DRIVE_ATTR, DRIVE_FOLDER, SOURCE_DRIVE, encodeNames } from "shared/drive/contract";
import { DriveFill, DriveMeter, Payee, drivePayouts } from "shared/drive/meter";
import { OddsRow, stormTable } from "shared/drive/storm";
import { dockRateBp } from "shared/economy/income";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { ProfileV1 } from "shared/profile/schema";
import { serverClock } from "../serverClock";
import { logEconomySource } from "./Analytics";
import { cloneTemplate } from "./BotBuilder";
import * as Profile from "./Profile";

const TICK_SECONDS = 1;

const meter = new DriveMeter(DRIVE);
let folder: Folder | undefined;

function publish(): void {
	if (!folder) return;
	folder.SetAttribute(DRIVE_ATTR.points, meter.points());
	folder.SetAttribute(DRIVE_ATTR.target, meter.target());
	folder.SetAttribute(DRIVE_ATTR.stormEndsAt, meter.stormEndsAt());
	folder.SetAttribute(DRIVE_ATTR.stormOddsBp, DRIVE.storm.mutationOddsBp);
	folder.SetAttribute(DRIVE_ATTR.names, encodeNames(meter.beaconNames()));
}

/** True while a Bonus Storm runs in this server. */
export function stormActive(): boolean {
	return meter.stormActive(serverClock.now());
}

/** The mutation odds multiplier in basis points right now: 20000 in a storm, else 10000. */
export function mutationOddsBp(): number {
	return meter.mutationOddsBp(serverClock.now());
}

/** A mutation roll table with the Bonus Storm applied when one runs (sums stay at 10,000). */
export function stormRollTable(rows: ReadonlyArray<OddsRow>): Array<OddsRow> {
	return stormTable(rows, mutationOddsBp());
}

/**
 * Pays each contributor still in the server, through the ledger. Who is paid and how much is the
 * pure drivePayouts (specced); this only looks players up and applies the mints. Frozen profiles
 * get nothing, and neither does a player who is leaving (a leaver can trigger the fill by
 * lowering the target).
 */
function reward(fill: DriveFill, leaving?: Player): void {
	const present = new Map<number, { player: Player; data: ProfileV1 }>();
	const payee = (userId: number): Payee => {
		const player = Players.GetPlayerByUserId(userId);
		if (!player || player.Parent !== Players) return { state: "absent", dockRateBp: 0 };
		if (player === leaving) return { state: "leaving", dockRateBp: 0 };
		const session = Profile.sessionOf(player);
		if (!session) return { state: "absent", dockRateBp: 0 };
		if (session.frozen()) return { state: "frozen", dockRateBp: 0 };
		const data = session.data();
		present.set(userId, { player, data });
		return { state: "present", dockRateBp: dockRateBp(data, ECONOMY) };
	};
	for (const pay of drivePayouts(fill.contributors, payee, DRIVE.rewardDockSeconds, DRIVE.rewardMinScrap)) {
		const p = present.get(pay.userId);
		if (!p) continue;
		if (mintScrap(p.data, SOURCE_DRIVE, pay.amount)) {
			p.player.SetAttribute(PLAYER_ATTR.scrap, p.data.scrap);
			logEconomySource(p.player, SOURCE_DRIVE, pay.amount, p.data.scrap, "salvage_drive");
		}
	}
}

function onFill(fill: DriveFill | undefined, leaving?: Player): void {
	if (fill) {
		print(`[Haulbeam] Salvage Drive filled by ${fill.contributors.size()} players; Bonus Storm until ${fill.stormEndsAt}`);
		const [ok, err] = pcall(() => reward(fill, leaving));
		if (!ok) warn(`[Haulbeam] Salvage Drive reward failed: ${tostring(err)}`);
	}
	publish();
}

/**
 * One docked tow, after the dock-claim checks passed and the bot rebooted. Keyed by userId and a
 * display name so the smoke test can call it without a real Player.
 */
export function addTow(userId: number, displayName: string): boolean {
	const r = meter.addTow(userId, displayName, serverClock.now());
	onFill(r.fill);
	return r.counted;
}

/** Called by Dock.ts for an accepted dock claim. */
export function onTowDocked(player: Player): void {
	addTow(player.UserId, player.DisplayName);
}

function countPlayers(leaving?: Player): void {
	let n = 0;
	for (const p of Players.GetPlayers()) if (p !== leaving) n += 1;
	onFill(meter.setPlayers(n, serverClock.now()), leaving);
}

/** The beacon mast: the uploaded beacon_mast mesh once the art has loaded, else its fallback. */
export function buildBeacon(): Model {
	Workspace.FindFirstChild(BEACON_NAME)?.Destroy();
	const built = cloneTemplate(BEACON_ASSET);
	const beacon = built.model;
	beacon.Name = BEACON_NAME;
	beacon.SetAttribute("TemplateSource", built.source);
	beacon.ModelStreamingMode = Enum.ModelStreamingMode.Persistent;
	const p = DRIVE.beaconPosition;
	beacon.PivotTo(new CFrame(p.x, p.y, p.z).mul(CFrame.Angles(0, math.rad(30), 0)));
	beacon.Parent = Workspace;
	return beacon;
}

export function start(): void {
	folder = new Instance("Folder");
	folder.Name = DRIVE_FOLDER;
	folder.Parent = ReplicatedStorage;
	buildBeacon();
	countPlayers();
	Players.PlayerAdded.Connect(() => countPlayers());
	Players.PlayerRemoving.Connect((p) => countPlayers(p));
	task.spawn(() => {
		for (;;) {
			task.wait(TICK_SECONDS);
			if (meter.update(serverClock.now())) publish();
		}
	});
}
