// Wires the slice-7 client: the Registry screen, opened from the REGISTRY button on the menu rail
// or the terminal's prompt on the dock; the wear buttons; the unlock toast; and the Lite form of the dock
// banners. The Registry state comes only from the player's attributes (shared/registry/contract),
// which the server sets before Ready, so nothing here waits on Workspace.
import { CollectionService, Players, ProximityPromptService, ReplicatedStorage } from "@rbxts/services";
import { ART_FOLDER_NAME } from "shared/art/attach";
import { CosmeticId, CosmeticSlot } from "shared/content/generatedRegistry";
import { decodeBook, decodeOwned, isCosmeticId, isWearableId } from "shared/registry/book";
import {
	BANNER_SCROLL_SPEED,
	DOCK_BANNER_TAG,
	REGISTRY_ATTR,
	REGISTRY_PROMPT,
	REGISTRY_REMOTES,
} from "shared/registry/contract";
import { ATTR_READY, REMOTES_FOLDER } from "shared/tow/contract";
import { isLite, onLiteChanged } from "./settings/lite";
import { registerMenu } from "./ui/MenuRail";
import { RegistryState, createRegistryPanel, rewardToastText } from "./ui/RegistryPanel";
import { COLORS, GLASS_TRANSPARENCY, RADIUS, uiFont } from "./ui/theme";

/** The unlock toast waits for the reveal card (2 s reboot + its hold) before it shows. */
const TOAST_DELAY = 4;
const TOAST_SECONDS = 4;
/** AssetLoader sets this on its folder when every template is in. */
const ART_READY_ATTR = "Ready";

function readState(player: Player): RegistryState {
	const beam = player.GetAttribute(REGISTRY_ATTR.beam);
	const banner = player.GetAttribute(REGISTRY_ATTR.banner);
	return {
		book: decodeBook(player.GetAttribute(REGISTRY_ATTR.book)),
		owned: decodeOwned(player.GetAttribute(REGISTRY_ATTR.owned)),
		// A shop beam colour (slice 11a) is worn through the same attribute.
		beam: isWearableId(beam) ? beam : "",
		banner: isWearableId(banner) ? banner : "",
	};
}

function remote(name: string): RemoteEvent | undefined {
	const r = ReplicatedStorage.FindFirstChild(REMOTES_FOLDER)?.FindFirstChild(name);
	return r !== undefined && r.IsA("RemoteEvent") ? r : undefined;
}

function toast(gui: ScreenGui, message: string): void {
	const f = new Instance("TextLabel");
	f.Name = "RegistryToast";
	f.AnchorPoint = new Vector2(0.5, 0);
	f.Position = new UDim2(0.5, 0, 0, 72);
	f.Size = UDim2.fromOffset(420, 44);
	f.BackgroundColor3 = COLORS.glassTint;
	f.BackgroundTransparency = GLASS_TRANSPARENCY;
	f.TextColor3 = COLORS.success;
	f.FontFace = uiFont(Enum.FontWeight.Bold);
	f.TextSize = 18;
	f.Text = message;
	const c = new Instance("UICorner");
	c.CornerRadius = new UDim(0, RADIUS.chip);
	c.Parent = f;
	f.Parent = gui;
	task.delay(TOAST_SECONDS, () => f.Destroy());
}

/** Dock banners scroll their chevron strip; Lite mode holds it still. Banners may stream in late. */
function startBannerLite(): void {
	const apply = (banner: Instance) => {
		const strip = banner.FindFirstChild("Strip", true);
		if (strip !== undefined && strip.IsA("Beam")) strip.TextureSpeed = isLite() ? 0 : BANNER_SCROLL_SPEED;
	};
	CollectionService.GetInstanceAddedSignal(DOCK_BANNER_TAG).Connect((b) => {
		// The strip is a descendant; give it a frame to arrive with the model.
		task.defer(apply, b);
	});
	const all = () => {
		for (const b of CollectionService.GetTagged(DOCK_BANNER_TAG)) apply(b);
	};
	onLiteChanged(all);
	all();
}

export function startRegistryClient(): void {
	const player = Players.LocalPlayer;
	startBannerLite();
	task.spawn(() => {
		while (player.GetAttribute(ATTR_READY) !== true) player.GetAttributeChangedSignal(ATTR_READY).Wait();
		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamRegistry";
		gui.ResetOnSpawn = false;
		gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
		gui.DisplayOrder = 5;
		gui.Parent = player.WaitForChild("PlayerGui");

		const panel = createRegistryPanel(gui, {
			onEquip: (slot: CosmeticSlot, id: CosmeticId | "") => remote(REGISTRY_REMOTES.equip)?.FireServer(slot, id),
			isLite,
		});
		const update = () => panel.setState(readState(player));
		for (const name of [REGISTRY_ATTR.book, REGISTRY_ATTR.owned, REGISTRY_ATTR.beam, REGISTRY_ATTR.banner]) {
			player.GetAttributeChangedSignal(name).Connect(update);
		}
		update();

		// The rail runs onOpen only when the panel actually opens, so RegistryOpened fires once per open.
		const menu = registerMenu({
			id: "registry",
			order: 40,
			label: "REGISTRY",
			panel: panel.frame,
			onOpen: () => {
				panel.shown();
				remote(REGISTRY_REMOTES.opened)?.FireServer();
			},
			onClose: () => panel.hidden(),
		});
		ProximityPromptService.PromptTriggered.Connect((prompt) => {
			if (prompt.Name === REGISTRY_PROMPT && !menu.isOpen()) menu.open();
		});
		onLiteChanged(() => panel.redraw());

		// Portraits appear once the meshes have loaded: redraw when the art folder reports Ready.
		task.spawn(() => {
			const art = ReplicatedStorage.WaitForChild(ART_FOLDER_NAME);
			if (art.GetAttribute(ART_READY_ATTR) !== true) art.GetAttributeChangedSignal(ART_READY_ATTR).Wait();
			panel.redraw();
		});

		const rewards = ReplicatedStorage.WaitForChild(REMOTES_FOLDER, 30)?.WaitForChild(REGISTRY_REMOTES.reward, 30);
		if (rewards === undefined || !rewards.IsA("RemoteEvent")) {
			warn("[Haulbeam] registry reward remote missing; unlock toasts are off");
			return;
		}
		rewards.OnClientEvent.Connect((id: unknown) => {
			if (!isCosmeticId(id)) return;
			task.delay(TOAST_DELAY, () => toast(gui, rewardToastText(id)));
		});
	});
}
