// Wires the slice-11a client: the SHOP button on the menu rail, the shop screen, the live pass prices
// and the purchase prompt. What the player owns and wears comes only from the attributes the
// Registry publishes (shared/registry/contract); wearing goes through EquipCosmetic like the
// Registry's rewards. The purchase prompt is Roblox's own (MarketplaceService), so there is no
// remote of ours for it, and it is never shown for a pass whose id is 0.
import { MarketplaceService, Players, ReplicatedStorage } from "@rbxts/services";
import { PassKey, ShopCosmeticId } from "shared/content/generatedShop";
import { decodeOwned, isWearableId } from "shared/registry/book";
import { REGISTRY_ATTR, REGISTRY_REMOTES } from "shared/registry/contract";
import { isPassLive, livePasses, passById, passOf } from "shared/shop/passes";
import { PriceInfo, priceFromInfo } from "shared/shop/view";
import { ATTR_READY, REMOTES_FOLDER } from "shared/tow/contract";
import { registerMenu } from "./ui/MenuRail";
import { ShopState, createShopPanel } from "./ui/ShopPanel";
import { COLORS, GLASS_TRANSPARENCY, RADIUS, uiFont } from "./ui/theme";

const TOAST_SECONDS = 4;

function remote(name: string): RemoteEvent | undefined {
	const r = ReplicatedStorage.FindFirstChild(REMOTES_FOLDER)?.FindFirstChild(name);
	return r !== undefined && r.IsA("RemoteEvent") ? r : undefined;
}

function toast(gui: ScreenGui, message: string): void {
	const f = new Instance("TextLabel");
	f.Name = "ShopToast";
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

function wornId(player: Player, attr: string): string {
	const id = player.GetAttribute(attr);
	return isWearableId(id) ? id : "";
}

export function startShopClient(): void {
	const player = Players.LocalPlayer;
	task.spawn(() => {
		while (player.GetAttribute(ATTR_READY) !== true) player.GetAttributeChangedSignal(ATTR_READY).Wait();
		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamShop";
		gui.ResetOnSpawn = false;
		gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
		gui.DisplayOrder = 5;
		gui.Parent = player.WaitForChild("PlayerGui");

		const prices = new Map<PassKey, PriceInfo>();
		const panel = createShopPanel(gui, {
			onBuy: (key) => {
				const pass = passOf(key);
				// Never prompt a pass that does not exist yet.
				if (!isPassLive(pass)) return;
				const [ok, err] = pcall(() => MarketplaceService.PromptGamePassPurchase(player, pass.passId));
				if (!ok) warn(`[Haulbeam] purchase prompt failed: ${tostring(err)}`);
			},
			onWear: (slot: "beam" | "dock", id: ShopCosmeticId | "") => remote(REGISTRY_REMOTES.equip)?.FireServer(slot, id),
		});
		const readState = (): ShopState => ({
			owned: decodeOwned(player.GetAttribute(REGISTRY_ATTR.owned)),
			worn: { beam: wornId(player, REGISTRY_ATTR.beam), dock: wornId(player, REGISTRY_ATTR.dock) },
			prices,
		});
		const update = () => panel.setState(readState());
		for (const name of [REGISTRY_ATTR.owned, REGISTRY_ATTR.beam, REGISTRY_ATTR.dock]) {
			player.GetAttributeChangedSignal(name).Connect(update);
		}
		update();

		// Live prices, read once per session for the passes that exist.
		for (const pass of livePasses()) {
			task.spawn(() => {
				const [ok, info] = pcall(() => MarketplaceService.GetProductInfoAsync(pass.passId, Enum.InfoType.GamePass));
				prices.set(pass.key, ok ? priceFromInfo(info) : "offsale");
				update();
			});
		}

		// Under REGISTRY (40), above SETTINGS (90).
		registerMenu({
			id: "shop",
			order: 50,
			label: "SHOP",
			panel: panel.frame,
			onOpen: () => panel.shown(),
			onClose: () => panel.hidden(),
		});

		// The server grants on its own copy of this event; the client only says thanks.
		MarketplaceService.PromptGamePassPurchaseFinished.Connect((buyer, passId, purchased) => {
			if (buyer !== player || !purchased) return;
			const pass = passById(passId);
			if (pass !== undefined) toast(gui, `${pass.displayName} unlocked. Wear it from the shop.`);
		});
	});
}
