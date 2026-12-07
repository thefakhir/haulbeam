// Relay Pad placement markers: for each zone, a see-through box where the pad goes (or stands,
// once owned) with a floating card showing its status and price, and a Buy button. It only
// draws shared/zones/view relayPadViews; every rule and string is there. The pad mesh itself
// (pad_relay) is placed by the server (ZoneArt); this marker shows its status and buy prompt.
// zoneClient mounts it.

import { ZoneId } from "shared/content/generatedZones";
import { ZoneStateSource } from "shared/zones/seams";
import { RelayPadView, relayPadViews } from "shared/zones/view";
import { DEFAULT_ZONE_UI_THEME, ZoneUiTheme } from "./zoneUiTheme";

function statusColor(theme: ZoneUiTheme, status: RelayPadView["status"]): Color3 {
	if (status === "owned") return theme.padOwned;
	if (status === "for_sale") return theme.padForSale;
	if (status === "too_expensive") return theme.padTooExpensive;
	return theme.padLocked;
}

/** The folder of Buy cards under the GUI parent. */
export const RELAY_CARDS_FOLDER = "RelayPadCards";

export interface RelayPadMarkers {
	destroy(): void;
}

function drawMarker(
	theme: ZoneUiTheme,
	folder: Folder,
	guiFolder: Folder,
	view: RelayPadView,
	onBuy: (zone: ZoneId) => void,
): void {
	const c = view.bay.centre;
	const h = view.bay.halfSize;
	const box = new Instance("Part");
	box.Name = `RelayPad_${view.zone}`;
	box.Anchored = true;
	box.CanCollide = false;
	box.CanQuery = false;
	box.CanTouch = false;
	box.Material = Enum.Material.ForceField;
	box.Color = statusColor(theme, view.status);
	box.Transparency = view.status === "owned" ? 0.4 : 0.7;
	box.Size = new Vector3(h.x * 2, 0.4, h.z * 2);
	box.CFrame = new CFrame(c.x, c.y - h.y, c.z);

	const gui = new Instance("BillboardGui");
	gui.Name = "Card";
	gui.Size = UDim2.fromOffset(220, 96);
	gui.StudsOffset = new Vector3(0, h.y * 2 + 2, 0);
	gui.AlwaysOnTop = false;
	gui.MaxDistance = 120;
	gui.Active = true;
	gui.ResetOnSpawn = false;
	// Under PlayerGui with an Adornee, so the Buy button receives input.
	gui.Adornee = box;
	gui.Parent = guiFolder;

	const title = new Instance("TextLabel");
	title.BackgroundTransparency = 1;
	title.Size = new UDim2(1, 0, 0, 24);
	title.FontFace = theme.font(Enum.FontWeight.Bold);
	title.TextSize = 18;
	title.TextColor3 = theme.text;
	title.Text = view.title;
	title.Parent = gui;

	const caption = new Instance("TextLabel");
	caption.BackgroundTransparency = 1;
	caption.Position = UDim2.fromOffset(0, 24);
	caption.Size = new UDim2(1, 0, 0, 22);
	caption.FontFace = theme.font(Enum.FontWeight.SemiBold);
	caption.TextSize = 15;
	caption.TextColor3 = statusColor(theme, view.status);
	caption.Text = view.caption;
	caption.Parent = gui;

	if (view.status !== "owned") {
		const button = new Instance("TextButton");
		button.Name = "Buy";
		button.Position = UDim2.fromOffset(20, 52);
		button.Size = new UDim2(1, -40, 0, 36);
		button.AutoButtonColor = view.buttonEnabled;
		button.BackgroundColor3 = view.buttonEnabled ? theme.accent : theme.stroke;
		button.TextColor3 = view.buttonEnabled ? theme.textOnAccent : theme.text;
		button.FontFace = theme.font(Enum.FontWeight.Bold);
		button.TextSize = 16;
		button.Text = view.buttonLabel;
		button.Parent = gui;
		if (view.buttonEnabled) button.Activated.Connect(() => onBuy(view.zone));
	}
	box.Parent = folder;
}

/**
 * Draws a marker for every zone's Relay Pad: boxes under `worldParent` (a client-only spot in
 * Workspace) and cards under `guiParent` (the player's PlayerGui, so buttons get input),
 * redrawing on every state change. `onBuy` gets the zone id; the server decides.
 */
export function mountRelayPadMarkers(
	worldParent: Instance,
	guiParent: Instance,
	source: ZoneStateSource,
	onBuy: (zone: ZoneId) => void,
	theme: ZoneUiTheme = DEFAULT_ZONE_UI_THEME,
): RelayPadMarkers {
	const folder = new Instance("Folder");
	folder.Name = "RelayPadMarkers";
	folder.Parent = worldParent;
	const guiFolder = new Instance("Folder");
	guiFolder.Name = RELAY_CARDS_FOLDER;
	guiFolder.Parent = guiParent;
	const redraw = () => {
		folder.ClearAllChildren();
		guiFolder.ClearAllChildren();
		for (const view of relayPadViews(source.current())) drawMarker(theme, folder, guiFolder, view, onBuy);
	};
	redraw();
	const stop = source.subscribe(redraw);
	return {
		destroy() {
			stop();
			folder.Destroy();
			guiFolder.Destroy();
		},
	};
}
