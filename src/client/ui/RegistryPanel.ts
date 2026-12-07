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
// a mesh loads, a card shows the family emblem instead.
import { Workspace } from "@rbxts/services";
import { familyOf } from "shared/collection/catalog";
import { imageUri } from "shared/art/loadPlan";
import { COSMETICS, CosmeticId, CosmeticSlot, REGISTRY_PAGES } from "shared/content/generatedRegistry";
import { ART_IMAGES, ArtImageKey } from "shared/generated/art";
import { RegistryBook, cosmeticOf, progressOf } from "shared/registry/book";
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
const TAB_H = 40;
const HEADER_H = 64;
const FOOTER_H = 72;
/** Behind an unseen model's black silhouette: the disabled-text tone, about 4:1 against black. */
const SILHOUETTE_PLATE = COLORS.textDisabled;

export interface RegistryState {
	readonly book: RegistryBook;
	readonly owned: ReadonlyArray<CosmeticId>;
	/** The worn beam colour and banner ids, or "". */
	readonly beam: string;
	readonly banner: string;
}

export interface RegistryPanelProps {
	readonly onClose: () => void;
	readonly onEquip: (slot: CosmeticSlot, id: CosmeticId | "") => void;
	readonly isLite: () => boolean;
}

export interface RegistryPanel {
	readonly frame: Frame;
	readonly setState: (state: RegistryState) => void;
	readonly setVisible: (visible: boolean) => void;
	readonly isVisible: () => boolean;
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
function notch(target: Instance, width: number, height: number): void {
	const t = notchGradientPoint(width, height, NOTCH_PX);
	const g = new Instance("UIGradient");
	g.Rotation = -45;
	g.Transparency = new NumberSequence([
		new NumberSequenceKeypoint(0, 0),
		new NumberSequenceKeypoint(math.max(0, t - 0.001), 0),
		new NumberSequenceKeypoint(t, 1),
		new NumberSequenceKeypoint(1, 1),
	]);
	g.Parent = target;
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

	const frame = new Instance("Frame");
	frame.Name = "RegistryPanel";
	frame.AnchorPoint = new Vector2(0.5, 0.5);
	frame.Position = UDim2.fromScale(0.5, 0.5);
	frame.Size = UDim2.fromOffset(WIDTH, HEIGHT);
	frame.BackgroundColor3 = COLORS.glassTint;
	frame.BackgroundTransparency = GLASS_TRANSPARENCY;
	frame.BorderSizePixel = 0;
	frame.Visible = false;
	corner(RADIUS.panel, frame);
	const edge = stroke(COLORS.stroke, frame);
	notch(frame, WIDTH, HEIGHT);
	notch(edge, WIDTH, HEIGHT);
	const scale = new Instance("UIScale");
	scale.Parent = frame;
	const fit = () => {
		const cam = Workspace.CurrentCamera;
		const v = cam !== undefined ? cam.ViewportSize : new Vector2(1920, 1080);
		scale.Scale = math.clamp(math.min(1, (v.X * 0.96) / WIDTH, (v.Y * 0.9) / HEIGHT), 0.4, 1);
	};
	fit();
	Workspace.CurrentCamera?.GetPropertyChangedSignal("ViewportSize").Connect(fit);

	// Header: title, overall progress, close.
	const title = text(frame, "REGISTRY", TYPE_SIZE.screenTitle - 4, Enum.FontWeight.Regular);
	title.FontFace = titleFont();
	title.Position = UDim2.fromOffset(SPACE.panelPadding, 10);
	title.Size = new UDim2(1, -120, 0, 32);
	const overall = text(frame, "", TYPE_SIZE.body - 2, Enum.FontWeight.SemiBold, COLORS.textSecondary);
	overall.Name = "Overall";
	overall.Position = UDim2.fromOffset(SPACE.panelPadding, 40);
	overall.Size = new UDim2(1, -120, 0, 20);
	const close = new Instance("TextButton");
	close.Name = "Close";
	close.AnchorPoint = new Vector2(1, 0);
	// Clear of the notch.
	close.Position = new UDim2(1, -SPACE.panelPadding - NOTCH_PX, 0, 12);
	close.Size = UDim2.fromOffset(48, 48);
	close.BackgroundTransparency = 1;
	close.Text = "X";
	close.TextColor3 = COLORS.textPrimary;
	close.FontFace = uiFont(Enum.FontWeight.Bold);
	close.TextSize = 22;
	close.Parent = frame;
	close.Activated.Connect(() => props.onClose());

	// Tabs: one per family page (emblem and count), then the stretch pages.
	const tabs = new Instance("Frame");
	tabs.Name = "Tabs";
	tabs.BackgroundTransparency = 1;
	tabs.Position = UDim2.fromOffset(SPACE.panelPadding, HEADER_H);
	tabs.Size = new UDim2(1, -2 * SPACE.panelPadding, 0, TAB_H);
	tabs.Parent = frame;
	const tabLayout = new Instance("UIListLayout");
	tabLayout.FillDirection = Enum.FillDirection.Horizontal;
	tabLayout.SortOrder = Enum.SortOrder.LayoutOrder;
	tabLayout.Padding = new UDim(0, 6);
	tabLayout.Parent = tabs;

	const body = new Instance("Frame");
	body.Name = "Body";
	body.BackgroundTransparency = 1;
	body.Position = UDim2.fromOffset(SPACE.panelPadding, HEADER_H + TAB_H + 12);
	body.Size = new UDim2(1, -2 * SPACE.panelPadding, 1, -(HEADER_H + TAB_H + 12 + FOOTER_H));
	body.Parent = frame;

	const footer = new Instance("Frame");
	footer.Name = "Footer";
	footer.BackgroundTransparency = 1;
	footer.AnchorPoint = new Vector2(0, 1);
	footer.Position = new UDim2(0, SPACE.panelPadding, 1, -12);
	footer.Size = new UDim2(1, -2 * SPACE.panelPadding, 0, FOOTER_H - 12);
	footer.Parent = frame;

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
					icon.Position = UDim2.fromOffset(6, 7);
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
		b.Size = UDim2.fromOffset(200, 48);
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
		if (frame.Visible) render();
	}

	frame.Parent = parent;
	return {
		frame,
		setState: (incoming) => {
			state = incoming;
			if (frame.Visible) render();
		},
		setVisible: (visible) => {
			frame.Visible = visible;
			if (visible) {
				fit();
				render();
			} else {
				releasePortraits();
			}
		},
		isVisible: () => frame.Visible,
		redraw: () => {
			releasePortraits();
			if (props.isLite()) cache.clear();
			if (frame.Visible) render();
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
