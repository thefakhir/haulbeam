// The MY DOCK panel: the MY DOCK button on the menu rail (under UPGRADES) opens a glass panel listing the bots
// on the player's own pads, one row each (pad, name, rarity, income) with an EVICT button. EVICT
// asks to confirm, naming the bot, its rarity and its income; an Epic or better bot, or a
// soulbound Echo bot, asks a second time. Then only the bot's uid goes to the server (EvictBot),
// which checks everything and answers with EvictResult. The rows are read from the player's own
// plot in the world (the bot models carry their uid, model, rarity, pad, income and bound flag as
// attributes). One eviction is in flight at a time, and EVICT is greyed out while the player's
// economy is frozen.
// The rail (MenuRail.ts) opens and closes the panel; closing it by any route cancels an open
// confirm. The confirm dialog is a modal over the HUD, not a menu, so this file shows and hides it
// itself (tests/node/menuRail.test.ts lists it). On a short screen the rail cuts the panel
// short: the title stays and the rows scroll under it.
import { Players, Workspace } from "@rbxts/services";
import { isModelId, isRarityId, modelOf, rarityOf, rarityRank } from "shared/collection/catalog";
import { formatRate } from "shared/collection/reveal";
import { BOT_ATTR, DOCKS_FOLDER, PLAYER_ATTR, PLOT_BOTS_FOLDER, plotName } from "shared/fleet/contract";
import {
	EvictWords,
	evictConfirmWords,
	evictResultText,
	evictSecondWords,
	needsSecondConfirm,
} from "shared/fleet/evict";
import { FleetNet } from "../net/fleetNet";
import { registerMenu, setScrollFit } from "./MenuRail";
import { button, COLORS, glassPanel, TYPE_SIZE, uiFont } from "./theme";

const ROW_HEIGHT = 52;
/** EVICT fills its row (46 px), for touch. */
const EVICT_H = 44;
/** The first row's top: under the title, and clear of the rail's X in the top-right corner. */
const TOP = 52;
const PANEL_WIDTH = 420;
/** The glass panel's padding, top and bottom (theme glassPanel). */
const PAD = 20;
/** The least height worth drawing: the top padding, the title and two rows. */
const MIN_H = PAD + TOP + 2 * ROW_HEIGHT;
/** Seconds to wait for EvictResult before the buttons come back (the answer may be lost). */
const ANSWER_TIMEOUT = 4;

interface Row {
	readonly uid: string;
	readonly pad: number;
	readonly name: string;
	readonly rarity: string;
	readonly rarityColor: Color3;
	readonly rank: number;
	readonly rateText: string;
	/** Soulbound (an Echo bot): evicting it asks a second time. */
	readonly bound: boolean;
}

function text(parent: Instance, value: string, size: number, bold: boolean, color: Color3): TextLabel {
	const l = new Instance("TextLabel");
	l.BackgroundTransparency = 1;
	l.TextXAlignment = Enum.TextXAlignment.Left;
	l.TextYAlignment = Enum.TextYAlignment.Top;
	l.TextWrapped = true;
	l.FontFace = uiFont(bold ? Enum.FontWeight.Bold : Enum.FontWeight.Regular);
	l.TextSize = size;
	l.TextColor3 = color;
	l.Text = value;
	l.Parent = parent;
	return l;
}

/** The bot rows of the player's own plot, in pad order. */
function ownRows(): Array<Row> {
	const out = new Array<Row>();
	const plot = Players.LocalPlayer.GetAttribute(PLAYER_ATTR.plot);
	if (!typeIs(plot, "number")) return out;
	const folder = Workspace.FindFirstChild(DOCKS_FOLDER)?.FindFirstChild(plotName(plot))?.FindFirstChild(PLOT_BOTS_FOLDER);
	if (folder === undefined) return out;
	for (const m of folder.GetChildren()) {
		const uid = m.GetAttribute(BOT_ATTR.uid);
		const model = m.GetAttribute(BOT_ATTR.model);
		const rarity = m.GetAttribute(BOT_ATTR.rarity);
		const pad = m.GetAttribute(BOT_ATTR.pad);
		const rate = m.GetAttribute(BOT_ATTR.rateBp);
		if (!typeIs(uid, "string") || !typeIs(pad, "number") || !isModelId(model) || !isRarityId(rarity)) continue;
		const r = rarityOf(rarity);
		out.push({
			uid,
			pad,
			name: modelOf(model).displayName,
			rarity: r.displayName,
			rarityColor: Color3.fromHex(r.colorHex),
			rank: rarityRank(rarity),
			rateText: `+${formatRate(typeIs(rate, "number") ? rate : 0)} Scrap/s`,
			bound: m.GetAttribute(BOT_ATTR.bound) === true,
		});
	}
	out.sort((a, b) => a.pad < b.pad);
	return out;
}

export function createDockPanel(gui: ScreenGui, net: FleetNet): void {
	const player = Players.LocalPlayer;

	const panel = glassPanel("DockPanel", gui);
	panel.Size = UDim2.fromOffset(PANEL_WIDTH, 120);
	panel.ZIndex = 5;
	// The title leaves the top-right corner to the rail's X.
	text(panel, "MY DOCK", TYPE_SIZE.body, true, COLORS.textPrimary).Size = new UDim2(1, -56, 0, 24);
	// Under the title the rows and the status line scroll when the rail cuts the panel short.
	const scroll = new Instance("ScrollingFrame");
	scroll.Name = "Scroll";
	scroll.BackgroundTransparency = 1;
	scroll.BorderSizePixel = 0;
	scroll.Position = UDim2.fromOffset(0, TOP);
	scroll.Size = new UDim2(1, 10, 1, -TOP);
	scroll.CanvasSize = new UDim2();
	scroll.ScrollingDirection = Enum.ScrollingDirection.Y;
	scroll.ScrollBarThickness = 6;
	scroll.ScrollBarImageColor3 = COLORS.strokeHi;
	scroll.VerticalScrollBarInset = Enum.ScrollBarInset.ScrollBar;
	scroll.Parent = panel;
	const list = new Instance("Frame");
	list.Name = "Rows";
	list.BackgroundTransparency = 1;
	list.Size = new UDim2(1, 0, 0, 0);
	list.Parent = scroll;
	const status = text(scroll, "", TYPE_SIZE.label, false, COLORS.textSecondary);
	status.Name = "Status";
	/** The panel's full height for the rows drawn last (the rail may draw it shorter). */
	let naturalHeight = 120;
	const refit = setScrollFit(panel, {
		natural: () => new Vector2(PANEL_WIDTH, naturalHeight),
		minHeight: MIN_H,
		onFit: (h) => {
			panel.Size = UDim2.fromOffset(PANEL_WIDTH, h);
		},
	});

	// The confirm dialog, over everything.
	const dialog = glassPanel("EvictConfirm", gui);
	dialog.AnchorPoint = new Vector2(0.5, 0.5);
	dialog.Position = UDim2.fromScale(0.5, 0.5);
	dialog.Size = UDim2.fromOffset(440, 230);
	dialog.ZIndex = 20;
	dialog.Visible = false;
	const dTitle = text(dialog, "", TYPE_SIZE.cardTitle, true, COLORS.textPrimary);
	dTitle.Name = "Title";
	dTitle.Size = new UDim2(1, 0, 0, 30);
	const dBody = text(dialog, "", TYPE_SIZE.body, false, COLORS.textSecondary);
	dBody.Name = "Body";
	dBody.Position = UDim2.fromOffset(0, 40);
	dBody.Size = new UDim2(1, 0, 0, 100);
	const cancel = button("Cancel", "CANCEL", "secondary", dialog);
	cancel.AnchorPoint = new Vector2(0, 1);
	cancel.Position = new UDim2(0, 0, 1, -6);
	cancel.Size = UDim2.fromOffset(160, 48);
	cancel.TextSize = TYPE_SIZE.body;
	const confirm = button("Confirm", "EVICT", "danger", dialog);
	confirm.AnchorPoint = new Vector2(1, 1);
	confirm.Position = new UDim2(1, 0, 1, -6);
	confirm.Size = UDim2.fromOffset(200, 48);
	confirm.TextSize = TYPE_SIZE.body;

	let onConfirm: (() => void) | undefined;
	const ask = (words: EvictWords, onYes: () => void) => {
		dTitle.Text = words.title;
		dBody.Text = words.body;
		confirm.Text = words.confirm;
		onConfirm = onYes;
		dialog.Visible = true;
	};
	cancel.Activated.Connect(() => {
		onConfirm = undefined;
		dialog.Visible = false;
	});
	confirm.Activated.Connect(() => {
		const chosen = onConfirm;
		onConfirm = undefined;
		dialog.Visible = false;
		chosen?.();
	});

	let inFlight: Row | undefined;
	const frozen = () => player.GetAttribute(PLAYER_ATTR.frozen) === true;

	const send = (row: Row) => {
		inFlight = row;
		status.Text = `Evicting ${row.name}...`;
		net.evict(row.uid);
		task.delay(ANSWER_TIMEOUT, () => {
			if (inFlight !== row) return;
			inFlight = undefined;
			render();
		});
		render();
	};

	const startEvict = (row: Row) => {
		if (inFlight !== undefined || frozen()) return;
		ask(evictConfirmWords(row.name, row.rarity, row.rateText), () => {
			if (needsSecondConfirm(row.rank, row.bound)) ask(evictSecondWords(row.name, row.rarity, row.bound), () => send(row));
			else send(row);
		});
	};

	function render(): void {
		for (const c of list.GetChildren()) c.Destroy();
		const rows = ownRows();
		rows.forEach((row, i) => {
			const f = new Instance("Frame");
			f.Name = `Pad${row.pad + 1}`;
			f.BackgroundColor3 = COLORS.surface2;
			f.BackgroundTransparency = 0.3;
			f.Position = UDim2.fromOffset(0, i * ROW_HEIGHT);
			f.Size = new UDim2(1, 0, 0, ROW_HEIGHT - 6);
			f.Parent = list;
			const c = new Instance("UICorner");
			c.CornerRadius = new UDim(0, 10);
			c.Parent = f;
			const name = text(f, `${row.pad + 1}. ${row.name}`, TYPE_SIZE.body, true, COLORS.textPrimary);
			name.Position = UDim2.fromOffset(10, 4);
			name.Size = UDim2.fromOffset(230, 22);
			const sub = text(f, `${row.rarity}  ${row.rateText}`, TYPE_SIZE.label, false, row.rarityColor);
			sub.Position = UDim2.fromOffset(10, 26);
			sub.Size = UDim2.fromOffset(230, 18);
			const evict = button("Evict", "EVICT", "danger", f);
			evict.AnchorPoint = new Vector2(1, 0.5);
			evict.Position = new UDim2(1, -8, 0.5, -2);
			evict.Size = UDim2.fromOffset(100, EVICT_H);
			evict.TextSize = TYPE_SIZE.label;
			const usable = inFlight === undefined && !frozen();
			evict.Active = usable;
			evict.AutoButtonColor = usable;
			evict.BackgroundTransparency = usable ? 0 : 0.6;
			evict.Activated.Connect(() => startEvict(row));
		});
		const listHeight = math.max(rows.size(), 1) * ROW_HEIGHT;
		list.Size = new UDim2(1, 0, 0, listHeight);
		if (rows.size() === 0 && status.Text === "") {
			status.Text = "No bots on your pads yet. Tow a wreck into your dock bay to land one.";
		}
		status.Position = UDim2.fromOffset(0, 4 + listHeight);
		status.Size = new UDim2(1, 0, 0, 40);
		scroll.CanvasSize = UDim2.fromOffset(0, 4 + listHeight + 40);
		naturalHeight = TOP + 4 + listHeight + 40 + 2 * PAD;
		panel.Size = UDim2.fromOffset(PANEL_WIDTH, naturalHeight);
		// The rail fits it to the screen again (it may cut it short; the rows then scroll).
		refit();
	}

	net.onEvictResult((ok, uid, reason) => {
		const row = inFlight !== undefined && inFlight.uid === uid ? inFlight : undefined;
		inFlight = undefined;
		status.Text = evictResultText(ok, row?.name ?? "The bot", reason);
		// The bot's model leaves the plot a moment later; the folder watch redraws then too.
		render();
	});

	// Redraw while open whenever the plot's bots change.
	let watched: Instance | undefined;
	const watchFolder = () => {
		const plot = player.GetAttribute(PLAYER_ATTR.plot);
		if (!typeIs(plot, "number")) return;
		const folder = Workspace.FindFirstChild(DOCKS_FOLDER)?.FindFirstChild(plotName(plot))?.FindFirstChild(PLOT_BOTS_FOLDER);
		if (folder === undefined || folder === watched) return;
		watched = folder;
		const redraw = () => {
			if (menu.isOpen()) task.defer(render);
		};
		folder.ChildAdded.Connect(redraw);
		folder.ChildRemoved.Connect(redraw);
	};

	const menu = registerMenu({
		id: "dock",
		order: 15,
		label: "MY DOCK",
		panel,
		place: "left",
		onOpen: () => {
			status.Text = "";
			watchFolder();
			render();
		},
		// A confirm left open would outlive its panel: closing the panel (its button, the X,
		// Escape, B or opening another menu) cancels it.
		onClose: () => {
			onConfirm = undefined;
			dialog.Visible = false;
		},
	});
	player.GetAttributeChangedSignal(PLAYER_ATTR.frozen).Connect(() => {
		if (menu.isOpen()) render();
	});
}
