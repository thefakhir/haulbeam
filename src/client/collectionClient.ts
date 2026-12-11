// Wires the slice-4 client: the reveal card when the player's wreck reboots into a bot, and the
// odds viewer behind the ODDS button on the menu rail. Both read shared content only: the reveal
// payload carries ids and numbers, and the odds come from the same roll-table source the server
// rolls with.
import { Players, ReplicatedStorage, Workspace } from "@rbxts/services";
import { modelOf } from "shared/collection/catalog";
import { oddsViewerData } from "shared/collection/odds";
import { REVEAL_REMOTE_NAME, parseRevealPayload, revealCardView } from "shared/collection/reveal";
import { weatherOddsSections } from "shared/weather/odds";
import { weatherRollTableSource } from "shared/weather/rollSource";
import { activeWeatherAt } from "shared/weather/schedule";
import { ART_IMAGES, ArtImageKey } from "shared/generated/art";
import { ATTR_READY, REMOTES_FOLDER } from "shared/tow/contract";
import { REBOOT_TIMELINE } from "shared/fleet/rebootLook";
import type { ModelId } from "shared/content/generatedCollection";
import { buildPortrait, canPortrait } from "./registry/viewports";
import { isLite } from "./settings/lite";
import { TUTORIAL_ATTR, isTutorialStep } from "shared/tutorial/steps";
import { tutorialOdds } from "shared/tutorial/scripted";
import { ZONE_ATTR } from "shared/zones/contract";
import { isZoneId } from "shared/zones/state";
import { registerMenu } from "./ui/MenuRail";
import { createOddsViewer } from "./ui/OddsViewer";
import { RevealCard, createRevealCard } from "./ui/RevealCard";


/** How often an open odds viewer checks whether the weather or the zone changed under it. */
const ODDS_WATCH_SECONDS = 1;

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
		// between zones), with the mutation table of the weather holding now, then the weather
		// tables and every boosted mutation table (slice 6); read again each time the viewer opens,
		// and redrawn while it is open whenever the weather or the zone changes.
		const zoneNow = () => {
			const here = player.GetAttribute(ZONE_ATTR.current);
			return isZoneId(here) ? here : "dock_ring";
		};
		let shownKey = "";
		const stepNow = () => {
			const step = player.GetAttribute(TUTORIAL_ATTR);
			return isTutorialStep(step) ? step : undefined;
		};
		const currentOdds = () => {
			const zone = zoneNow();
			const now = Workspace.GetServerTimeNow();
			const step = stepNow();
			shownKey = `${zone}|${activeWeatherAt(now)}|${step ?? ""}`;
			const base = oddsViewerData(weatherRollTableSource.tablesFor({ zone, now }));
			// Slice 8: while a scripted catch of the guide is ahead, its "Tutorial bonus" odds lead.
			const data = step !== undefined ? tutorialOdds(step, base) : base;
			return { label: data.label, sections: [...data.sections, ...weatherOddsSections(now)] };
		};
		const viewer = createOddsViewer(gui, { data: currentOdds() });
		registerMenu({ id: "odds", order: 20, label: "ODDS", panel: viewer.frame, onOpen: () => viewer.update(currentOdds()) });
		task.spawn(() => {
			for (;;) {
				task.wait(ODDS_WATCH_SECONDS);
				if (!viewer.frame.Visible) continue;
				const key = `${zoneNow()}|${activeWeatherAt(Workspace.GetServerTimeNow())}|${stepNow() ?? ""}`;
				if (key === shownKey) continue;
				const [ok, err] = pcall(() => viewer.update(currentOdds()));
				if (!ok) warn(`[Haulbeam] odds refresh failed: ${tostring(err)}`);
			}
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
			// The card slides up just after the eyes light (bible 6.6, shared/fleet/rebootLook).
			task.delay(REBOOT_TIMELINE.cardAt, () => {
				card?.destroy();
				card = createRevealCard(gui, { view, portrait: portrait(payload.model) });
			});
		});
	});
}
