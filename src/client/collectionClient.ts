// Wires the slice-4 client: the reveal card when the player's wreck reboots into a bot, and the
// odds viewer behind an ODDS button. Both read shared content only: the reveal payload carries ids
// and numbers, and the odds come from the same roll-table source the server rolls with.
import { Players, ReplicatedStorage, Workspace } from "@rbxts/services";
import { modelOf } from "shared/collection/catalog";
import { oddsViewerData } from "shared/collection/odds";
import { REVEAL_REMOTE_NAME, parseRevealPayload, revealCardView } from "shared/collection/reveal";
import { baseRollTableSource } from "shared/collection/tables";
import { ART_IMAGES, ArtImageKey } from "shared/generated/art";
import { ATTR_READY, REMOTES_FOLDER } from "shared/tow/contract";
import type { ModelId } from "shared/content/generatedCollection";
import { buildPortrait, canPortrait } from "./registry/viewports";
import { isLite } from "./settings/lite";
import { ZONE_ATTR } from "shared/zones/contract";
import { isZoneId } from "shared/zones/state";
import { createOddsViewer } from "./ui/OddsViewer";
import { RevealCard, createRevealCard } from "./ui/RevealCard";
import { COLORS, GLASS_TRANSPARENCY, uiFont } from "./ui/theme";

/** The card slides up with the bot's name, 1.6 s into the reboot (bible 6.6). */
const CARD_AT = 1.6;

/**
 * The card's portrait: the bot's mesh in a ViewportFrame (slice 7, client/registry/viewports) when
 * it has loaded and Lite mode is off, else the family emblem.
 */
function portrait(model: ModelId): ((slot: Frame) => void) | undefined {
	const fallback = emblem(modelOf(model).family);
	if (isLite() || !canPortrait(model)) return fallback;
	return (slot) => {
		const vf = buildPortrait(model, false);
		if (vf) vf.Parent = slot;
		else fallback?.(slot);
	};
}

/** The family emblem in the card's portrait slot, when the family has one. */
function emblem(family: string): ((slot: Frame) => void) | undefined {
	const key = `emblem_${family}`;
	if (!(key in ART_IMAGES)) return undefined;
	const image = ART_IMAGES[key as ArtImageKey];
	return (slot) => {
		const img = new Instance("ImageLabel");
		img.Name = "Emblem";
		img.BackgroundTransparency = 1;
		img.Size = UDim2.fromScale(1, 1);
		img.Image = `rbxassetid://${image.assetId}`;
		img.ScaleType = Enum.ScaleType.Fit;
		img.Parent = slot;
	};
}

function oddsButton(gui: ScreenGui, onClick: () => void): void {
	const open = new Instance("TextButton");
	open.Name = "OddsButton";
	open.AnchorPoint = new Vector2(0, 0.5);
	open.Position = new UDim2(0, 8, 0.5, 52);
	open.Size = UDim2.fromOffset(120, 40);
	open.BackgroundColor3 = COLORS.glassTint;
	open.BackgroundTransparency = GLASS_TRANSPARENCY;
	open.TextColor3 = COLORS.accent;
	open.FontFace = uiFont(Enum.FontWeight.Bold);
	open.TextSize = 17;
	open.Text = "ODDS";
	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(0, 10);
	corner.Parent = open;
	open.Parent = gui;
	open.Activated.Connect(onClick);
}

export function startCollectionClient(): void {
	const player = Players.LocalPlayer;
	task.spawn(() => {
		while (player.GetAttribute(ATTR_READY) !== true) player.GetAttributeChangedSignal(ATTR_READY).Wait();
		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamCollectionHud";
		gui.ResetOnSpawn = false;
		gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
		gui.Parent = player.WaitForChild("PlayerGui");

		// The odds the server rolls with now in the zone the player stands in (the Dock Ring
		// between zones); read again each time the viewer opens.
		const currentOdds = () => {
			const here = player.GetAttribute(ZONE_ATTR.current);
			const zone = isZoneId(here) ? here : "dock_ring";
			return oddsViewerData(baseRollTableSource.tablesFor({ zone, now: Workspace.GetServerTimeNow() }));
		};
		const viewer = createOddsViewer(gui, { data: currentOdds(), onClose: () => viewer.setVisible(false) });
		viewer.setVisible(false);
		oddsButton(gui, () => {
			viewer.update(currentOdds());
			viewer.setVisible(true);
		});

		let card: RevealCard | undefined;
		const folder = ReplicatedStorage.WaitForChild(REMOTES_FOLDER, 30);
		const remote = folder?.WaitForChild(REVEAL_REMOTE_NAME, 30);
		if (!remote || !remote.IsA("RemoteEvent")) {
			warn("[Haulbeam] reveal remote missing; reveal cards are off");
			return;
		}
		remote.OnClientEvent.Connect((raw: unknown) => {
			const payload = parseRevealPayload(raw);
			if (!payload) return;
			const view = revealCardView(payload);
			task.delay(CARD_AT, () => {
				card?.destroy();
				card = createRevealCard(gui, { view, portrait: portrait(payload.model) });
			});
		});
	});
}
