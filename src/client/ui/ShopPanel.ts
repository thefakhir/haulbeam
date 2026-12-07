// The cosmetic shop screen (slice 11a): a plain glass panel (bible 6.2, no terminal notch) with
// one row per game pass and a line about private servers.
// - A pass row: name, description and the buy button (price, OWNED, OFF SALE or COMING SOON for
//   a pass that does not exist yet), then one swatch per cosmetic with WEAR / TAKE OFF once owned.
// - A beam swatch is its main colour edged in its halo; a dock swatch is the deck colour with a
//   ring in the ring colour.
// Everything shown comes from shared/shop/view; this file lays it out.
import { Workspace } from "@rbxts/services";
import { PassKey, ShopCosmeticId } from "shared/content/generatedShop";
import { PRIVATE_SERVER_TEXT, PassRowView, PriceInfo, SwatchView, WornLooks, shopRows } from "shared/shop/view";
import { COLORS, GLASS_TRANSPARENCY, RADIUS, SPACE, TYPE_SIZE, button, corner, stroke, titleFont, uiFont } from "./theme";

/** Panel size at the 1080 px reference height; a UIScale fits it to small screens. */
const WIDTH = 720;
const HEIGHT = 500;
const HEADER_H = 56;
const ROW_H = 176;
const SWATCH_W = 150;
const SWATCH_H = 92;

export interface ShopState {
	readonly owned: ReadonlyArray<string>;
	readonly worn: WornLooks;
	readonly prices: ReadonlyMap<PassKey, PriceInfo>;
}

export interface ShopPanelProps {
	readonly onClose: () => void;
	/** Only called for a row whose view allows a purchase prompt. */
	readonly onBuy: (key: PassKey) => void;
	readonly onWear: (slot: "beam" | "dock", id: ShopCosmeticId | "") => void;
}

export interface ShopPanel {
	readonly frame: Frame;
	readonly setState: (state: ShopState) => void;
	readonly setVisible: (visible: boolean) => void;
	readonly isVisible: () => boolean;
}

function text(parent: Instance, value: string, size: number, weight: Enum.FontWeight, color = COLORS.textPrimary): TextLabel {
	const l = new Instance("TextLabel");
	l.BackgroundTransparency = 1;
	l.Text = value;
	l.TextColor3 = color;
	l.FontFace = uiFont(weight);
	l.TextSize = size;
	l.TextXAlignment = Enum.TextXAlignment.Left;
	l.TextTruncate = Enum.TextTruncate.AtEnd;
	l.Parent = parent;
	return l;
}

export function createShopPanel(parent: Instance, props: ShopPanelProps): ShopPanel {
	let state: ShopState = { owned: [], worn: { beam: "", dock: "" }, prices: new Map() };

	const frame = new Instance("Frame");
	frame.Name = "ShopPanel";
	frame.AnchorPoint = new Vector2(0.5, 0.5);
	frame.Position = UDim2.fromScale(0.5, 0.5);
	frame.Size = UDim2.fromOffset(WIDTH, HEIGHT);
	frame.BackgroundColor3 = COLORS.glassTint;
	frame.BackgroundTransparency = GLASS_TRANSPARENCY;
	frame.BorderSizePixel = 0;
	frame.Visible = false;
	corner(RADIUS.panel, frame);
	stroke(COLORS.stroke, frame);
	const scale = new Instance("UIScale");
	scale.Parent = frame;
	const fit = () => {
		const cam = Workspace.CurrentCamera;
		const v = cam !== undefined ? cam.ViewportSize : new Vector2(1920, 1080);
		scale.Scale = math.clamp(math.min(1, (v.X * 0.96) / WIDTH, (v.Y * 0.9) / HEIGHT), 0.4, 1);
	};
	fit();
	Workspace.CurrentCamera?.GetPropertyChangedSignal("ViewportSize").Connect(fit);

	const title = text(frame, "SHOP", TYPE_SIZE.screenTitle - 4, Enum.FontWeight.Regular);
	title.FontFace = titleFont();
	title.Position = UDim2.fromOffset(SPACE.panelPadding, 12);
	title.Size = new UDim2(1, -120, 0, 32);
	const close = new Instance("TextButton");
	close.Name = "Close";
	close.AnchorPoint = new Vector2(1, 0);
	close.Position = new UDim2(1, -SPACE.panelPadding, 0, 8);
	close.Size = UDim2.fromOffset(48, 48);
	close.BackgroundTransparency = 1;
	close.Text = "X";
	close.TextColor3 = COLORS.textPrimary;
	close.FontFace = uiFont(Enum.FontWeight.Bold);
	close.TextSize = 22;
	close.Parent = frame;
	close.Activated.Connect(() => props.onClose());

	const body = new Instance("Frame");
	body.Name = "Body";
	body.BackgroundTransparency = 1;
	body.Position = UDim2.fromOffset(SPACE.panelPadding, HEADER_H);
	body.Size = new UDim2(1, -2 * SPACE.panelPadding, 1, -HEADER_H - SPACE.panelPadding);
	body.Parent = frame;

	function swatch(parentFrame: Instance, view: SwatchView, x: number): void {
		const card = new Instance("Frame");
		card.Name = `Swatch_${view.id}`;
		card.Position = UDim2.fromOffset(x, 0);
		card.Size = UDim2.fromOffset(SWATCH_W, SWATCH_H);
		card.BackgroundColor3 = view.worn ? COLORS.surface3 : COLORS.surface2;
		card.BorderSizePixel = 0;
		corner(RADIUS.chip, card);
		stroke(view.worn ? COLORS.strokeHi : COLORS.stroke, card);
		card.Parent = parentFrame;

		const chip = new Instance("Frame");
		chip.Name = "Chip";
		chip.Position = UDim2.fromOffset(8, 8);
		chip.Size = UDim2.fromOffset(28, 28);
		chip.BorderSizePixel = 0;
		corner(14, chip);
		if (view.slot === "beam") {
			chip.BackgroundColor3 = Color3.fromHex(view.mainHex);
			const edge = stroke(Color3.fromHex(view.glowHex), chip);
			edge.Thickness = 3;
		} else {
			chip.BackgroundColor3 = Color3.fromHex(view.glowHex);
			const ring = new Instance("Frame");
			ring.Name = "Ring";
			ring.AnchorPoint = new Vector2(0.5, 0.5);
			ring.Position = UDim2.fromScale(0.5, 0.5);
			ring.Size = UDim2.fromOffset(16, 16);
			ring.BackgroundTransparency = 1;
			corner(8, ring);
			const edge = stroke(Color3.fromHex(view.mainHex), ring);
			edge.Thickness = 3;
			ring.Parent = chip;
		}
		chip.Parent = card;

		const name = text(card, view.name, TYPE_SIZE.label + 1, Enum.FontWeight.Bold, view.owned ? COLORS.textPrimary : COLORS.textSecondary);
		name.Position = UDim2.fromOffset(42, 8);
		name.Size = new UDim2(1, -48, 0, 28);
		name.TextWrapped = true;

		if (!view.owned) {
			const locked = text(card, "IN THE PACK", TYPE_SIZE.label, Enum.FontWeight.Bold, COLORS.textDisabled);
			locked.Position = UDim2.fromOffset(8, 52);
			locked.Size = new UDim2(1, -16, 0, 32);
			locked.TextXAlignment = Enum.TextXAlignment.Center;
			return;
		}
		const b = button(`Wear_${view.id}`, view.actionText, view.worn ? "secondary" : "primary", card);
		b.Position = UDim2.fromOffset(8, 44);
		b.Size = new UDim2(1, -16, 0, 40);
		b.TextSize = TYPE_SIZE.label + 2;
		b.Activated.Connect(() => props.onWear(view.slot, view.worn ? "" : view.id));
	}

	function row(view: PassRowView, y: number): void {
		const r = new Instance("Frame");
		r.Name = `Pass_${view.key}`;
		r.BackgroundTransparency = 1;
		r.Position = UDim2.fromOffset(0, y);
		r.Size = new UDim2(1, 0, 0, ROW_H);
		r.Parent = body;

		const name = text(r, view.title, TYPE_SIZE.cardTitle, Enum.FontWeight.Bold);
		name.Size = new UDim2(1, -200, 0, 28);
		const desc = text(r, view.description, TYPE_SIZE.label + 1, Enum.FontWeight.Regular, COLORS.textSecondary);
		desc.Position = UDim2.fromOffset(0, 30);
		desc.Size = new UDim2(1, -200, 0, 38);
		desc.TextWrapped = true;
		desc.TextYAlignment = Enum.TextYAlignment.Top;

		const buy = button(`Buy_${view.key}`, view.buyText, view.canPrompt ? "primary" : "secondary", r);
		buy.AnchorPoint = new Vector2(1, 0);
		buy.Position = new UDim2(1, 0, 0, 4);
		buy.Size = UDim2.fromOffset(180, 52);
		if (view.canPrompt) {
			buy.Activated.Connect(() => props.onBuy(view.key));
		} else {
			buy.TextColor3 = view.buy === "owned" ? COLORS.success : COLORS.textDisabled;
		}

		const swatches = new Instance("Frame");
		swatches.Name = "Swatches";
		swatches.BackgroundTransparency = 1;
		swatches.Position = UDim2.fromOffset(0, 76);
		swatches.Size = new UDim2(1, 0, 0, SWATCH_H);
		swatches.Parent = r;
		view.swatches.forEach((s, i) => swatch(swatches, s, i * (SWATCH_W + SPACE.cardGap)));
	}

	function render(): void {
		body.ClearAllChildren();
		const rows = shopRows(state.owned, state.worn, state.prices);
		rows.forEach((v, i) => row(v, i * (ROW_H + SPACE.cardGap)));
		const note = text(body, PRIVATE_SERVER_TEXT, TYPE_SIZE.label + 1, Enum.FontWeight.SemiBold, COLORS.textSecondary);
		note.Position = UDim2.fromOffset(0, rows.size() * (ROW_H + SPACE.cardGap));
		note.Size = new UDim2(1, 0, 0, 22);
	}

	render();
	frame.Parent = parent;
	return {
		frame,
		setState: (s) => {
			state = s;
			if (frame.Visible) render();
		},
		setVisible: (visible) => {
			frame.Visible = visible;
			if (visible) render();
		},
		isVisible: () => frame.Visible,
	};
}
