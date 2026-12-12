// Wires the slice-5 client: the zone state from the player's attributes, the gate panel behind a
// ZONES button, the Relay Pad markers with their Buy cards, the gate barriers and the
// ZoneResult replies. The server decides every unlock and purchase; the client only asks.
import { Players, ReplicatedStorage, Workspace } from "@rbxts/services";
import { ZONES, ZONE_IDS, ZoneId } from "shared/content/generatedZones";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { ATTR_READY, REMOTES_FOLDER } from "shared/tow/contract";
import { ZONE_ATTR, ZONE_REMOTES, ZONE_RESULT_EVENT, ZoneRequestKind, decodeRelayList, decodeZoneList } from "shared/zones/contract";
import { gateVolume } from "shared/zones/layout";
import { ZONE_PANEL, zonePanelHeight, zonePanelMinHeight, zonePanelWidth } from "shared/zones/panelLayout";
import { StaticZoneStateSource, ZoneStateSource } from "shared/zones/seams";
import { ZonePlayerState, hasZone, isZoneId } from "shared/zones/state";
import { gateViews, relayPadViews } from "shared/zones/view";
import { registerMenu, setScrollFit } from "./ui/MenuRail";
import { RELAY_CARDS_FOLDER, mountRelayPadMarkers } from "./ui/RelayPadMarkers";
import { mountZoneGatePanel } from "./ui/ZoneGatePanel";
import { COLORS, GLASS_TRANSPARENCY, uiFont } from "./ui/theme";

/** Client-only Workspace folder for the barriers and pad markers. */
const CLIENT_FOLDER = "HaulbeamZonesClient";
/** How long a result line stays up. */
const RESULT_SECONDS = 3;

function numberAttr(player: Player, name: string): number {
	const v = player.GetAttribute(name);
	return typeIs(v, "number") ? v : 0;
}

/** The player's zone state as the server last published it. */
export function readZoneState(player: Player): ZonePlayerState {
	return {
		beamPower: numberAttr(player, PLAYER_ATTR.beamPower),
		scrap: numberAttr(player, PLAYER_ATTR.scrap),
		zones: decodeZoneList(player.GetAttribute(ZONE_ATTR.zones)),
		relays: decodeRelayList(player.GetAttribute(ZONE_ATTR.relays)),
	};
}

/**
 * What the panel and markers would draw differently: statuses and which buttons work. Scrap
 * ticks up every second; redrawing on each tick would rebuild the buttons under the player's
 * finger, so the progress text refreshes only when one of these changes or the panel opens.
 */
function drawKey(state: ZonePlayerState): string {
	const parts = new Array<string>();
	for (const g of gateViews(state)) parts.push(`${g.zone}:${g.status}:${g.buttonEnabled}`);
	for (const r of relayPadViews(state)) parts.push(`${r.zone}:${r.status}:${r.buttonEnabled}`);
	return parts.join("|");
}

/** A ZoneStateSource fed by the attributes. `refresh` pushes the latest state regardless. */
function attributeSource(player: Player): { source: ZoneStateSource; refresh: () => void } {
	const source = new StaticZoneStateSource(readZoneState(player));
	let key = drawKey(source.current());
	const update = (force: boolean) => {
		const state = readZoneState(player);
		const drawn = drawKey(state);
		if (!force && drawn === key) return;
		key = drawn;
		source.set(state);
	};
	for (const name of [PLAYER_ATTR.beamPower, PLAYER_ATTR.scrap, ZONE_ATTR.zones, ZONE_ATTR.relays]) {
		player.GetAttributeChangedSignal(name).Connect(() => update(false));
	}
	return { source, refresh: () => update(true) };
}

/** Faint walls on the gates the player has not opened. The server sends anyone past them back. */
function drawBarriers(folder: Folder, state: ZonePlayerState): void {
	folder.ClearAllChildren();
	for (const zone of ZONE_IDS) {
		const v = gateVolume(zone);
		if (v === undefined || hasZone(state, zone)) continue;
		const wall = new Instance("Part");
		wall.Name = `Gate_${zone}`;
		wall.Anchored = true;
		wall.CanCollide = false;
		wall.CanQuery = false;
		wall.CanTouch = false;
		wall.CastShadow = false;
		wall.Material = Enum.Material.ForceField;
		wall.Color = COLORS.accent;
		wall.Transparency = 0.4;
		wall.Size = new Vector3(v.halfSize.x * 2, v.halfSize.y * 2, v.halfSize.z * 2);
		wall.Position = new Vector3(v.centre.x, v.centre.y, v.centre.z);
		wall.Parent = folder;
	}
}

function resultLine(gui: ScreenGui): (text: string) => void {
	const l = new Instance("TextLabel");
	l.Name = "ZoneResult";
	l.AnchorPoint = new Vector2(0.5, 0);
	l.Position = new UDim2(0.5, 0, 0, 80);
	l.Size = UDim2.fromOffset(420, 36);
	l.BackgroundColor3 = COLORS.glassTint;
	l.BackgroundTransparency = GLASS_TRANSPARENCY;
	l.TextColor3 = COLORS.textPrimary;
	l.FontFace = uiFont(Enum.FontWeight.SemiBold);
	l.TextSize = 17;
	l.Visible = false;
	l.Parent = gui;
	let shown = 0;
	return (text) => {
		shown += 1;
		const mine = shown;
		l.Text = text;
		l.Visible = true;
		task.delay(RESULT_SECONDS, () => {
			if (shown === mine) l.Visible = false;
		});
	};
}

const REASON_TEXT: { readonly [reason: string]: string } = {
	scrap_low: "Not enough Scrap",
	beam_power_low: "Not enough Beam Power",
	needs_previous: "Open the zone before it first",
	unknown_zone: "Unknown zone",
	insufficient: "Not enough Scrap",
	zone_locked: "Open this zone first",
	frozen: "Purchases are paused for a moment",
	no_profile: "Your save is still loading",
};

function resultText(kind: ZoneRequestKind, zone: ZoneId, ok: boolean, reason: string): string {
	if (ok) return kind === "unlock" ? `${ZONES[zone].displayName} is open` : `${ZONES[zone].displayName} Relay Pad bought`;
	return REASON_TEXT[reason] ?? "Could not do that";
}

export function startZoneClient(): void {
	const player = Players.LocalPlayer;
	task.spawn(() => {
		while (player.GetAttribute(ATTR_READY) !== true) player.GetAttributeChangedSignal(ATTR_READY).Wait();
		const { source, refresh } = attributeSource(player);

		const world = new Instance("Folder");
		world.Name = CLIENT_FOLDER;
		world.Parent = Workspace;
		const barriers = new Instance("Folder");
		barriers.Name = "GateBarriers";
		barriers.Parent = world;
		drawBarriers(barriers, source.current());
		source.subscribe((state) => drawBarriers(barriers, state));

		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamZonesHud";
		gui.ResetOnSpawn = false;
		gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
		// With the other menu panels (5), over the HUD (HaulbeamHud is 1).
		gui.DisplayOrder = 5;
		gui.Parent = player.WaitForChild("PlayerGui");
		const showResult = resultLine(gui);

		const remotes = new Map<string, RemoteEvent>();
		const folder = ReplicatedStorage.WaitForChild(REMOTES_FOLDER, 30);
		const send = (name: string, zone: ZoneId) => remotes.get(name)?.FireServer(zone);

		// The zone cards under a title band that leaves room for the menu rail's X. The panel's full
		// size fits every card; on a short screen the rail draws it shorter and the cards scroll.
		const naturalHeight = () => zonePanelHeight(gateViews(source.current()).map((v) => v.lines.size()));
		const zonesPanel = new Instance("Frame");
		zonesPanel.Name = "ZoneGateHolder";
		zonesPanel.BackgroundTransparency = 1;
		zonesPanel.Size = UDim2.fromOffset(zonePanelWidth(), naturalHeight());
		zonesPanel.Parent = gui;
		const title = new Instance("TextLabel");
		title.Name = "Title";
		title.BackgroundTransparency = 1;
		title.Size = new UDim2(1, -56, 0, 44);
		title.Text = "ZONES";
		title.TextXAlignment = Enum.TextXAlignment.Left;
		title.TextColor3 = COLORS.accent;
		title.FontFace = uiFont(Enum.FontWeight.Bold);
		title.TextSize = 20;
		title.Parent = zonesPanel;
		mountZoneGatePanel(zonesPanel, source, (zone) => send(ZONE_REMOTES.unlockZone, zone));
		const cards = zonesPanel.FindFirstChild("ZoneGatePanel");
		if (cards && cards.IsA("GuiObject")) {
			cards.AnchorPoint = new Vector2(0, 0);
			cards.Position = UDim2.fromOffset(0, ZONE_PANEL.titlePx);
			cards.Size = new UDim2(1, 0, 1, -ZONE_PANEL.titlePx);
		}
		const refit = setScrollFit(zonesPanel, {
			natural: () => new Vector2(zonePanelWidth(), naturalHeight()),
			minHeight: zonePanelMinHeight(),
			onFit: (h) => {
				zonesPanel.Size = UDim2.fromOffset(zonePanelWidth(), h);
			},
		});
		// A card can gain or lose a line when a zone opens: fit the open panel again.
		source.subscribe(() => refit());
		registerMenu({ id: "zones", order: 30, label: "ZONES", panel: zonesPanel, place: "right", onOpen: refresh });
		// The Buy cards are BillboardGuis: they go straight under PlayerGui so their buttons get input.
		// They are set not to reset on spawn; if a respawn clears them anyway, mount them again.
		const playerGui = player.WaitForChild("PlayerGui");
		const mountMarkers = () =>
			mountRelayPadMarkers(world, playerGui, source, (zone) => send(ZONE_REMOTES.buyRelayPad, zone));
		let markers = mountMarkers();
		player.CharacterAdded.Connect(() => {
			task.defer(() => {
				if (playerGui.FindFirstChild(RELAY_CARDS_FOLDER) !== undefined) return;
				markers.destroy();
				markers = mountMarkers();
			});
		});

		if (!folder) {
			warn("[Haulbeam] remotes folder missing; zone purchases are off");
			return;
		}
		for (const name of [ZONE_REMOTES.unlockZone, ZONE_REMOTES.buyRelayPad, ZONE_RESULT_EVENT]) {
			task.spawn(() => {
				const remote = folder.WaitForChild(name, 30);
				if (!remote || !remote.IsA("RemoteEvent")) return;
				remotes.set(name, remote);
				if (name !== ZONE_RESULT_EVENT) return;
				remote.OnClientEvent.Connect((kind: unknown, zone: unknown, ok: unknown, reason: unknown) => {
					if (kind !== "unlock" && kind !== "relay") return;
					if (!isZoneId(zone) || !typeIs(ok, "boolean") || !typeIs(reason, "string")) return;
					showResult(resultText(kind, zone, ok, reason));
				});
			});
		}
	});
}
