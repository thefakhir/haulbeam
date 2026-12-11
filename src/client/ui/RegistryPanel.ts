// The Registry screen (slice 7): a station-terminal glass panel (bible 6.2: one notched corner,
// top right) with a tab per family page and the two stretch pages.
// - A family page shows its five models as 192x240 rarity cards (the uploaded frame_* images,
//   drawn at 0.625 scale); a seen model shows its portrait and name, an unseen one its black
//   silhouette and "???", on a plain card that does not give its tier away. Underneath: the page's
//   progress, its beam colour reward and the wear buttons.
// - The stretch pages (sizes, variants) list each seen model with one pip per size or variant.
//   Progress only: they have no reward and no button.
// Everything shown comes from shared/registry/view; this file lays it out. Portraits come from
// the cache (client/registry/viewports), built for the visible page only; in Lite mode, or before
// a mesh loads, a card shows the family emblem instead. The menu rail (MenuRail.ts) shows and
// hides the panel, places and scales it, and adds its X. On a short screen the rail cuts the
// panel short instead of shrinking it past reading: the header stays, and the tabs, the cards
// and the footer with the wear buttons scroll under it.
import { familyOf } from "shared/collection/catalog";
import { imageUri } from "shared/art/loadPlan";
import { COSMETICS, CosmeticId, CosmeticSlot, REGISTRY_PAGES } from "shared/content/generatedRegistry";
import { ART_IMAGES, ArtImageKey } from "shared/generated/art";
import { RegistryBook, WearableId, cosmeticOf, progressOf } from "shared/registry/book";
import {
	GridPage,
	gridPage,
	notchGradientPoint,
	overallText,
	pageCount,
	stretchKindAt,
	stretchPage,
} from "shared/registry/view";
import { PortraitCache, emblemImage } from "../registry/viewports";
import { setScrollFit } from "./MenuRail";
import { COLORS, GLASS_TRANSPARENCY, RADIUS, SPACE, TYPE_SIZE, button, corner, stroke, titleFont, uiFont } from "./theme";

/** Panel size at the 1080 px reference height; a UIScale fits it to small screens. */
const WIDTH = 720;
const HEIGHT = 480;
/** Bible 6.2: the terminal notch is a 14 px cut. */
const NOTCH_PX = 14;
/** Cards are the 192x240 frame images at this scale. */
const CARD_SCALE = 0.625;
const CARD_W = 192 * CARD_SCALE;
const CARD_H = 240 * CARD_SCALE;
/** Tabs and wear buttons are tall enough to land at about 44 px on a phone held sideways. */
const TAB_H = 52;
const WEAR_H = 52;
const HEADER_H = 64;
const FOOTER_H = 72;
/** Everything under the header scrolls; this tall at full size. */
const SCROLL_H = HEIGHT - HEADER_H;
const BODY_Y = TAB_H + 12;
const BODY_H = SCROLL_H - BODY_Y - FOOTER_H;
/** The least height worth drawing: the header, the tabs and part of the cards. */
const MIN_H = HEADER_H + TAB_H + 100;
/** Behind an unseen model's black silhouette: the disabled-text tone, about 4:1 against black. */
const SILHOUETTE_PLATE = COLORS.textDisabled;

export interface RegistryState {
	readonly book: RegistryBook;
	/** Every owned cosmetic id, Registry rewards and shop pass cosmetics alike. */
	readonly owned: ReadonlyArray<WearableId>;
	/** The worn beam colour and banner ids, or "". */
	readonly beam: string;
	readonly banner: string;
}

export interface RegistryPanelProps {
	readonly onEquip: (slot: CosmeticSlot, id: CosmeticId | "") => void;
	readonly isLite: () => boolean;
}

export interface RegistryPanel {
	readonly frame: Frame;
	readonly setState: (state: RegistryState) => void;
	/** The menu rail is about to show the panel: draw the current page. */
	readonly shown: () => void;
	/** The menu rail hid the panel: hand the portraits back to the cache. */
	readonly hidden: () => void;
	/** Redraws the current page (Lite changed, or the art finished loading). */
	readonly redraw: () => void;
	/** Opens a page by index (0 = the first family). */
	readonly showPage: (index: number) => void;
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

/** The 45-degree cut of the top-right corner: a gradient that turns fully transparent there. */
function notch(target: Instance, width: number, height: number): UIGradient {
	const g = new Instance("UIGradient");
	g.Rotation = -45;
	setNotch(g, width, height);
	g.Parent = target;
	return g;
}

/** Points the cut at the rect's size; the panel's height changes when the rail cuts it short. */
function setNotch(g: UIGradient, width: number, height: number): void {
	const t = notchGradientPoint(width, height, NOTCH_PX);
	g.Transparency = new NumberSequence([
		new NumberSequenceKeypoint(0, 0),
		new NumberSequenceKeypoint(math.max(0, t - 0.001), 0),
		new NumberSequenceKeypoint(t, 1),
		new NumberSequenceKeypoint(1, 1),
	]);
}

function frameImage(key: string | undefined): string {
	if (key === undefined || !(key in ART_IMAGES)) return "";
	return imageUri(ART_IMAGES[key as ArtImageKey].assetId);
}

export function createRegistryPanel(parent: Instance, props: RegistryPanelProps): RegistryPanel {
	let state: RegistryState = { book: {}, owned: [], beam: "", banner: "" };
	let page = 0;
	const cache = new PortraitCache();
	/** Portraits on screen now: unparented before a redraw so the cache keeps them. */
	let inUse = new Array<ViewportFrame>();

	/** Whether the menu rail shows the panel; it owns the panel's Visible (MenuRail.ts). */
	let open = false;

	const frame = new Instance("Frame");
	frame.Name = "RegistryPanel";
	frame.AnchorPoint = new Vector2(0.5, 0.5);
	frame.Position = UDim2.fromScale(0.5, 0.5);
	frame.Size = UDim2.fromOffset(WIDTH, HEIGHT);
	frame.BackgroundColor3 = COLORS.glassTint;
	frame.BackgroundTransparency = GLASS_TRANSPARENCY;
	frame.BorderSizePixel = 0;
	corner(RADIUS.panel, frame);
	const edge = stroke(COLORS.stroke, frame);
	const cuts = [notch(frame, WIDTH, HEIGHT), notch(edge, WIDTH, HEIGHT)];
	// The menu rail places the panel, scales it to fit the screen and adds its X (top right).

	// Header: title and overall progress.
	const title = text(frame, "REGISTRY", TYPE_SIZE.screenTitle - 4, Enum.FontWeight.Regular);
	title.FontFace = titleFont();
	title.Position = UDim2.fromOffset(SPACE.panelPadding, 10);
	title.Size = new UDim2(1, -120, 0, 32);
	const overall = text(frame, "", TYPE_SIZE.body - 2, Enum.FontWeight.SemiBold, COLORS.textSecondary);
	overall.Name = "Overall";
	overall.Position = UDim2.fromOffset(SPACE.panelPadding, 40);
	overall.Size = new UDim2(1, -120, 0, 20);

	// Under the header everything scrolls when the rail cuts the panel short.
	const scroll = new Instance("ScrollingFrame");
	scroll.Name = "Scroll";
	scroll.BackgroundTransparency = 1;
	scroll.BorderSizePixel = 0;
	scroll.Position = UDim2.fromOffset(0, HEADER_H);
	scroll.Size = new UDim2(1, 0, 1, -HEADER_H);
	scroll.CanvasSize = UDim2.fromOffset(0, SCROLL_H);
	scroll.ScrollingDirection = Enum.ScrollingDirection.Y;
	scroll.ScrollBarThickness = 6;
	scroll.ScrollBarImageColor3 = COLORS.strokeHi;
	scroll.Parent = frame;
	setScrollFit(frame, {
		natural: () => new Vector2(WIDTH, HEIGHT),
		minHeight: MIN_H,
		onFit: (h) => {
			frame.Size = UDim2.fromOffset(WIDTH, h);
			for (const g of cuts) setNotch(g, WIDTH, h);
		},
	});

	// Tabs: one per family page (emblem and count), then the stretch pages.
	const tabs = new Instance("Frame");
	tabs.Name = "Tabs";
	tabs.BackgroundTransparency = 1;
	tabs.Position = UDim2.fromOffset(SPACE.panelPadding, 0);
	tabs.Size = new UDim2(1, -2 * SPACE.panelPadding, 0, TAB_H);
	tabs.Parent = scroll;
	const tabLayout = new Instance("UIListLayout");
	tabLayout.FillDirection = Enum.FillDirection.Horizontal;
	tabLayout.SortOrder = Enum.SortOrder.LayoutOrder;
	tabLayout.Padding = new UDim(0, 6);
	tabLayout.Parent = tabs;

	const body = new Instance("Frame");
	body.Name = "Body";
	body.BackgroundTransparency = 1;
	body.Position = UDim2.fromOffset(SPACE.panelPadding, BODY_Y);
	body.Size = new UDim2(1, -2 * SPACE.panelPadding, 0, BODY_H);
	body.Parent = scroll;

	const footer = new Instance("Frame");
	footer.Name = "Footer";
	footer.BackgroundTransparency = 1;
	footer.Position = UDim2.fromOffset(SPACE.panelPadding, SCROLL_H - FOOTER_H);
	footer.Size = new UDim2(1, -2 * SPACE.panelPadding, 0, FOOTER_H - 12);
	footer.Parent = scroll;

	function releasePortraits(): void {
		for (const vf of inUse) vf.Parent = undefined;
		inUse = [];
	}

	function clear(container: Instance): void {
		for (const child of container.GetChildren()) {
			if (!child.IsA("UIListLayout") && !child.IsA("UIGridLayout")) child.Destroy();
		}
	}

	function renderTabs(): void {
		clear(tabs);
		const progress = progressOf(state.book);
		for (let i = 0; i < pageCount(); i++) {
			const kind = stretchKindAt(i);
			const tab = new Instance("TextButton");
			tab.Name = `Tab${i}`;
			tab.LayoutOrder = i;
			tab.AutoButtonColor = false;
			tab.BorderSizePixel = 0;
			tab.BackgroundColor3 = i === page ? COLORS.surface3 : COLORS.surface1;
			tab.TextColor3 = i === page ? COLORS.textPrimary : COLORS.textSecondary;
			tab.FontFace = uiFont(Enum.FontWeight.Bold);
			tab.TextSize = TYPE_SIZE.label + 1;
			corner(RADIUS.chip, tab);
			if (i === page) stroke(COLORS.strokeHi, tab);
			if (kind === undefined) {
				const p = progress.pages[i];
				tab.Size = UDim2.fromOffset(82, TAB_H);
				tab.Text = `   ${p.seen}/${p.total}`;
				const icon = emblemImage(p.family, false);
				if (icon) {
					icon.Size = UDim2.fromOffset(26, 26);
					icon.Position = UDim2.fromOffset(6, (TAB_H - 26) / 2);
					icon.Parent = tab;
				}
				if (p.rewarded) tab.TextColor3 = COLORS.success;
			} else {
				tab.Size = UDim2.fromOffset(84, TAB_H);
				tab.Text = kind === "sizes" ? "SIZES" : "VARIANTS";
			}
			tab.Parent = tabs;
			const index = i;
			tab.Activated.Connect(() => showPage(index));
		}
	}

	function card(parent: Instance, view: GridPage, i: number): void {
		const cell = view.cells[i];
		const holder = new Instance("Frame");
		holder.Name = `Card_${cell.model}`;
		holder.LayoutOrder = i;
		holder.Size = UDim2.fromOffset(CARD_W, CARD_H);
		holder.BackgroundColor3 = COLORS.surface2;
		holder.BackgroundTransparency = cell.seen ? 1 : 0;
		holder.BorderSizePixel = 0;
		holder.Parent = parent;
		const art = frameImage(cell.frameKey);
		if (cell.seen && art !== "") {
			const img = new Instance("ImageLabel");
			img.Name = "Frame";
			img.BackgroundTransparency = 1;
			img.Size = UDim2.fromScale(1, 1);
			img.Image = art;
			img.ScaleType = Enum.ScaleType.Stretch;
			img.Parent = holder;
		} else {
			corner(RADIUS.card, holder);
			stroke(cell.seen && cell.rarityColorHex !== undefined ? Color3.fromHex(cell.rarityColorHex) : COLORS.stroke, holder);
		}
		const slot = new Instance("Frame");
		slot.Name = "Portrait";
		slot.BackgroundTransparency = 1;
		slot.AnchorPoint = new Vector2(0.5, 0);
		slot.Position = new UDim2(0.5, 0, 0, 22);
		slot.Size = UDim2.fromOffset(CARD_W - 24, CARD_W - 24);
		slot.Parent = holder;
		const silhouette = !cell.seen;
		if (silhouette) {
			// A black silhouette needs a light plate behind it to read on the dark card (about 4:1).
			const plate = new Instance("Frame");
			plate.Name = "SilhouettePlate";
			plate.AnchorPoint = new Vector2(0.5, 0.5);
			plate.Position = UDim2.fromScale(0.5, 0.5);
			plate.Size = UDim2.fromScale(0.92, 0.92);
			plate.BackgroundColor3 = SILHOUETTE_PLATE;
			plate.BorderSizePixel = 0;
			plate.ZIndex = 1;
			corner(999, plate);
			plate.Parent = slot;
		}
		const vf = props.isLite() ? undefined : cache.take(cell.model, silhouette);
		if (vf !== undefined) {
			vf.ZIndex = 2;
			vf.Parent = slot;
			inUse.push(vf);
		} else {
			const icon = emblemImage(view.family, silhouette);
			if (icon) {
				icon.ZIndex = 2;
				icon.Parent = slot;
			}
		}
		const name = text(holder, cell.title, TYPE_SIZE.label + 2, Enum.FontWeight.Bold);
		name.Name = "Name";
		name.AnchorPoint = new Vector2(0.5, 1);
		name.Position = new UDim2(0.5, 0, 1, -12);
		name.Size = new UDim2(1, -16, 0, 20);
		name.TextXAlignment = Enum.TextXAlignment.Center;
		if (!cell.seen) name.TextColor3 = COLORS.textDisabled;
	}

	/** One wear button: WEAR, WORN (takes it off) or locked. */
	function wearButton(parentFrame: Instance, slot: CosmeticSlot, id: CosmeticId, lockedText: string, x: number): void {
		const owned = state.owned.includes(id);
		const worn = (slot === "beam" ? state.beam : state.banner) === id;
		const c = cosmeticOf(id);
		const b = button(`Wear_${id}`, "", owned ? (worn ? "secondary" : "primary") : "secondary", parentFrame);
		b.Position = UDim2.fromOffset(x, 4);
		b.Size = UDim2.fromOffset(200, WEAR_H);
		b.TextSize = TYPE_SIZE.label + 2;
		if (!owned) {
			b.Text = lockedText;
			b.TextColor3 = COLORS.textDisabled;
			b.AutoButtonColor = false;
			return;
		}
		b.Text = worn ? `${c.displayName.upper()}: TAKE OFF` : `WEAR ${c.displayName.upper()}`;
		const swatch = new Instance("Frame");
		swatch.Name = "Swatch";
		swatch.AnchorPoint = new Vector2(0, 0.5);
		swatch.Position = new UDim2(0, 8, 0.5, 0);
		swatch.Size = UDim2.fromOffset(16, 16);
		swatch.BackgroundColor3 = Color3.fromHex(c.mainHex);
		swatch.BorderSizePixel = 0;
		corner(8, swatch);
		swatch.Parent = b;
		b.Activated.Connect(() => props.onEquip(slot, worn ? "" : id));
	}

	function renderFamily(view: GridPage): void {
		const row = new Instance("Frame");
		row.Name = "Cards";
		row.BackgroundTransparency = 1;
		row.Size = UDim2.fromScale(1, 1);
		row.Parent = body;
		const layout = new Instance("UIListLayout");
		layout.FillDirection = Enum.FillDirection.Horizontal;
		layout.HorizontalAlignment = Enum.HorizontalAlignment.Center;
		layout.VerticalAlignment = Enum.VerticalAlignment.Center;
		layout.SortOrder = Enum.SortOrder.LayoutOrder;
		layout.Padding = new UDim(0, SPACE.cardGap);
		layout.Parent = row;
		view.cells.forEach((_, i) => card(row, view, i));

		const info = text(footer, `${view.title} · ${view.progressText}`, TYPE_SIZE.body, Enum.FontWeight.Bold);
		info.Size = new UDim2(0, 250, 0, 24);
		const reward = text(footer, view.rewardText, TYPE_SIZE.label + 1, Enum.FontWeight.SemiBold, view.rewarded ? COLORS.success : COLORS.textSecondary);
		reward.Position = UDim2.fromOffset(0, 26);
		reward.Size = new UDim2(0, 250, 0, 20);
		const beam = COSMETICS.find((c) => c.slot === "beam" && c.family === view.family);
		const banner = COSMETICS.find((c) => c.slot === "banner");
		const progress = progressOf(state.book);
		const pageProgress = progress.pages[view.index];
		if (beam) wearButton(footer, "beam", beam.id, `BEAM AT ${pageProgress.needed}/${pageProgress.total}`, 264);
		if (banner) wearButton(footer, "banner", banner.id, `BANNER AT ${progress.needed}/${progress.total}`, 476);
	}

	function renderStretch(kind: "sizes" | "variants"): void {
		const view = stretchPage(state.book, kind);
		const list = new Instance("ScrollingFrame");
		list.Name = "Rows";
		list.BackgroundTransparency = 1;
		list.BorderSizePixel = 0;
		list.Size = UDim2.fromScale(1, 1);
		list.ScrollBarThickness = 6;
		list.AutomaticCanvasSize = Enum.AutomaticSize.Y;
		list.CanvasSize = new UDim2();
		list.Parent = body;
		const layout = new Instance("UIListLayout");
		layout.SortOrder = Enum.SortOrder.LayoutOrder;
		layout.Padding = new UDim(0, 2);
		layout.Parent = list;
		const colW = math.floor(380 / view.columns.size());
		const header = new Instance("Frame");
		header.Name = "Header";
		header.BackgroundTransparency = 1;
		header.Size = new UDim2(1, -8, 0, 22);
		header.LayoutOrder = 0;
		header.Parent = list;
		view.columns.forEach((name, i) => {
			const l = text(header, name.upper(), TYPE_SIZE.label, Enum.FontWeight.Bold, COLORS.textSecondary);
			l.Position = UDim2.fromOffset(260 + i * colW, 0);
			l.Size = UDim2.fromOffset(colW, 22);
			l.TextXAlignment = Enum.TextXAlignment.Center;
		});
		if (view.rows.size() === 0) {
			const none = text(list, "Dock a bot to start this page.", TYPE_SIZE.body, Enum.FontWeight.Regular, COLORS.textSecondary);
			none.Size = new UDim2(1, 0, 0, 28);
			none.LayoutOrder = 1;
		}
		view.rows.forEach((r, ri) => {
			const row = new Instance("Frame");
			row.Name = `Row_${r.model}`;
			row.BackgroundTransparency = 1;
			row.Size = new UDim2(1, -8, 0, 24);
			row.LayoutOrder = ri + 1;
			row.Parent = list;
			const n = text(row, r.title, TYPE_SIZE.label + 2, Enum.FontWeight.SemiBold);
			n.Size = UDim2.fromOffset(250, 24);
			r.have.forEach((has, i) => {
				const pip = new Instance("Frame");
				pip.Name = `Pip${i}`;
				pip.AnchorPoint = new Vector2(0.5, 0.5);
				pip.Position = UDim2.fromOffset(260 + i * colW + colW / 2, 12);
				pip.Size = UDim2.fromOffset(14, 14);
				pip.BackgroundColor3 = has ? COLORS.accent : COLORS.surface3;
				pip.BorderSizePixel = 0;
				corner(7, pip);
				pip.Parent = row;
			});
		});
		const info = text(footer, `${view.title} · ${view.progressText}`, TYPE_SIZE.body, Enum.FontWeight.Bold);
		info.Size = new UDim2(1, 0, 0, 24);
		const note = text(footer, "Stretch page: no reward, just the full set.", TYPE_SIZE.label + 1, Enum.FontWeight.Regular, COLORS.textSecondary);
		note.Position = UDim2.fromOffset(0, 26);
		note.Size = new UDim2(1, 0, 0, 20);
	}

	function render(): void {
		releasePortraits();
		clear(body);
		clear(footer);
		overall.Text = overallText(state.book);
		renderTabs();
		const kind = stretchKindAt(page);
		if (kind !== undefined) {
			renderStretch(kind);
			return;
		}
		const view = gridPage(state.book, page);
		if (view) renderFamily(view);
	}

	function showPage(index: number): void {
		page = math.clamp(index, 0, pageCount() - 1);
		if (open) render();
	}

	frame.Parent = parent;
	return {
		frame,
		setState: (incoming) => {
			state = incoming;
			if (open) render();
		},
		shown: () => {
			open = true;
			render();
		},
		hidden: () => {
			open = false;
			releasePortraits();
		},
		redraw: () => {
			releasePortraits();
			if (props.isLite()) cache.clear();
			if (open) render();
		},
		showPage,
	};
}

/** The family page index of a model's family, for opening the Registry on a new bot's page. */
export function pageOfFamily(family: string): number {
	const i = REGISTRY_PAGES.findIndex((p) => p.family === family);
	return i >= 0 ? i : 0;
}

/** A short name for a cosmetic, for the unlock toast. */
export function rewardToastText(id: CosmeticId): string {
	const c = cosmeticOf(id);
	if (c.slot === "banner") return `Unlocked: ${c.displayName} for your dock`;
	const family = c.family !== undefined ? familyOf(c.family).displayName : "";
	return `Unlocked: ${c.displayName} beam (${family} page)`;
}
