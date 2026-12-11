// The cosmetic shop screen (slice 11a): a plain glass panel (bible 6.2, no terminal notch) with
// one row per game pass and a line about private servers.
// - A pass row: name, description and the buy button (price, OWNED, OFF SALE or COMING SOON for
//   a pass that does not exist yet), then one swatch per cosmetic with WEAR / TAKE OFF once owned.
// - A beam swatch is its main colour edged in its halo; a dock swatch is the deck colour with a
//   ring in the ring colour.
// Everything shown comes from shared/shop/view; this file lays it out. The menu rail
// (MenuRail.ts) shows and hides the panel, adds its X and scales it to fit the screen. On a short
// screen it cuts the panel short instead of shrinking it past reading: the title stays and the
// rows scroll.
import { PassKey, ShopCosmeticId } from "shared/content/generatedShop";
import { PRIVATE_SERVER_TEXT, PassRowView, PriceInfo, SwatchView, WornLooks, shopRows } from "shared/shop/view";
import { setScrollFit } from "./MenuRail";
import { COLORS, GLASS_TRANSPARENCY, RADIUS, SPACE, TYPE_SIZE, button, corner, stroke, titleFont, uiFont } from "./theme";

/** Panel size at the 1080 px reference height; the menu rail scales it down on small screens. */
const WIDTH = 720;
const HEIGHT = 500;
const HEADER_H = 56;
/** The least height worth drawing: the title and most of a row. */
const MIN_H = 210;
const ROW_H = 176;
const SWATCH_W = 150;
/** Tall enough for a 50 px WEAR button, about 44 px on a phone held sideways. */
const SWATCH_H = 100;

export interface ShopState {
	readonly owned: ReadonlyArray<string>;
	readonly worn: WornLooks;
	readonly prices: ReadonlyMap<PassKey, PriceInfo>;
}

export interface ShopPanelProps {
	/** Only called for a row whose view allows a purchase prompt. */
	readonly onBuy: (key: PassKey) => void;
	readonly onWear: (slot: "beam" | "dock", id: ShopCosmeticId | "") => void;
}

export interface ShopPanel {
	readonly frame: Frame;
	readonly setState: (state: ShopState) => void;
	/** The menu rail opened the panel: draw it. */
	readonly shown: () => void;
	/** The menu rail closed the panel. */
	readonly hidden: () => void;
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
	let open = false;

	const frame = new Instance("Frame");
	frame.Name = "ShopPanel";
	frame.AnchorPoint = new Vector2(0.5, 0.5);
	frame.Position = UDim2.fromScale(0.5, 0.5);
	frame.Size = UDim2.fromOffset(WIDTH, HEIGHT);
	frame.BackgroundColor3 = COLORS.glassTint;
	frame.BackgroundTransparency = GLASS_TRANSPARENCY;
	frame.BorderSizePixel = 0;
	corner(RADIUS.panel, frame);
	stroke(COLORS.stroke, frame);

	const title = text(frame, "SHOP", TYPE_SIZE.screenTitle - 4, Enum.FontWeight.Regular);
	title.FontFace = titleFont();
	title.Position = UDim2.fromOffset(SPACE.panelPadding, 12);
	// The top-right 48 px stay free for the rail's X.
	title.Size = new UDim2(1, -120, 0, 32);

	// The rows scroll under the title when the rail cuts the panel short.
	const body = new Instance("ScrollingFrame");
	body.Name = "Body";
	body.BackgroundTransparency = 1;
	body.BorderSizePixel = 0;
	body.Position = UDim2.fromOffset(SPACE.panelPadding, HEADER_H);
	body.Size = new UDim2(1, -2 * SPACE.panelPadding + 10, 1, -HEADER_H - SPACE.panelPadding);
	body.CanvasSize = new UDim2();
	body.ScrollingDirection = Enum.ScrollingDirection.Y;
	body.ScrollBarThickness = 6;
	body.ScrollBarImageColor3 = COLORS.strokeHi;
	body.VerticalScrollBarInset = Enum.ScrollBarInset.ScrollBar;
	body.Parent = frame;
	setScrollFit(frame, {
		natural: () => new Vector2(WIDTH, HEIGHT),
		minHeight: MIN_H,
		onFit: (h) => {
			frame.Size = UDim2.fromOffset(WIDTH, h);
		},
	});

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
		b.Size = new UDim2(1, -16, 0, 50);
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
		buy.Position = new UDim2(1, -4, 0, 4);
		buy.Size = UDim2.fromOffset(180, 56);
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
		const noteY = rows.size() * (ROW_H + SPACE.cardGap);
		note.Position = UDim2.fromOffset(0, noteY);
		note.Size = new UDim2(1, 0, 0, 22);
		body.CanvasSize = UDim2.fromOffset(0, noteY + 22 + 4);
	}

	render();
	frame.Parent = parent;
	return {
		frame,
		setState: (s) => {
			state = s;
			if (open) render();
		},
		shown: () => {
			open = true;
			render();
		},
		hidden: () => {
			open = false;
		},
	};
}
