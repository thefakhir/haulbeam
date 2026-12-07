// The upgrades shop (slice 3): the UPGRADES button on the menu rail (MenuRail.ts) opens a glass
// panel with one row per upgrade: its level, what the next level gives, its cost in Scrap and a
// BUY button. Buying sends only the upgrade id; the server reads the cost, spends it through the
// ledger and answers with UpgradeResult. Levels and Scrap come from player attributes, so the
// panel never trusts its own numbers. One purchase is in flight at a time, and the buttons are
// greyed out while the player's economy is frozen (the server refuses BuyUpgrade then).
import { Players } from "@rbxts/services";
import { DOCK, TOW, UPGRADES, UPGRADE_IDS, UpgradeId } from "shared/content/generated";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { upgradeAttr } from "shared/training/contract";
import { FIRST_SESSION_ATTR } from "shared/tutorial/airlock";
import { upgradeCost } from "shared/tutorial/price";
import { TrainingNet } from "../net/trainingNet";
import { registerMenu } from "./MenuRail";
import { COLORS, GLASS_TRANSPARENCY, uiFont } from "./theme";

const ROW_HEIGHT = 58;
/** The first row's top: under the title, and clear of the X in the top-right corner. */
const TOP = 48;

function attrNumber(player: Player, name: string): number {
	const v = player.GetAttribute(name);
	return typeIs(v, "number") ? v : 0;
}

/** What an upgrade's total value means, for the row text. */
function effectText(id: UpgradeId, value: number): string {
	switch (id) {
		case "beam_length":
			return `beam ${TOW.beamLengthStuds + value} studs`;
		case "tow_speed":
			return `+${value / 100}% tow speed`;
		case "tension_tolerance":
			return `tolerance ${TOW.tensionToleranceStuds + value} studs`;
		case "pad_slots":
			return `${math.max(DOCK.padCount, value)} pads`;
	}
}

function label(parent: Instance, text: string, x: number, y: number, w: number, size: number, bold: boolean): TextLabel {
	const l = new Instance("TextLabel");
	l.BackgroundTransparency = 1;
	l.Position = UDim2.fromOffset(x, y);
	l.Size = UDim2.fromOffset(w, size + 6);
	l.TextXAlignment = Enum.TextXAlignment.Left;
	l.FontFace = uiFont(bold ? Enum.FontWeight.Bold : Enum.FontWeight.Regular);
	l.TextSize = size;
	l.TextColor3 = COLORS.textPrimary;
	l.Text = text;
	l.Parent = parent;
	return l;
}

export function createUpgradesShop(gui: ScreenGui, net: TrainingNet): void {
	const player = Players.LocalPlayer;

	const panel = new Instance("Frame");
	panel.Name = "UpgradesShop";
	panel.Size = UDim2.fromOffset(360, TOP + ROW_HEIGHT * UPGRADE_IDS.size() + 30);
	panel.BackgroundColor3 = COLORS.glassTint;
	panel.BackgroundTransparency = GLASS_TRANSPARENCY;
	const pc = new Instance("UICorner");
	pc.CornerRadius = new UDim(0, 12);
	pc.Parent = panel;
	const ps = new Instance("UIStroke");
	ps.Color = COLORS.stroke;
	ps.Parent = panel;
	panel.Parent = gui;
	label(panel, "UPGRADES", 14, 8, 200, 20, true);
	const status = label(panel, "", 14, TOP + ROW_HEIGHT * UPGRADE_IDS.size(), 330, 14, false);

	// One purchase at a time: a BUY press waits for its UpgradeResult (or 3 s, if the answer was
	// lost), so a double tap never buys two levels at a price the player did not see.
	let pending = false;
	const frozen = () => player.GetAttribute(PLAYER_ATTR.frozen) === true;
	const refreshers = new Array<() => void>();
	UPGRADE_IDS.forEach((id, i) => {
		const upgrade = UPGRADES[id];
		const y = TOP + i * ROW_HEIGHT;
		const name = label(panel, upgrade.displayName, 14, y, 200, 17, true);
		const detail = label(panel, "", 14, y + 24, 230, 14, false);
		const buy = new Instance("TextButton");
		buy.Name = `Buy_${id}`;
		buy.Position = UDim2.fromOffset(250, y + 6);
		buy.Size = UDim2.fromOffset(96, 40);
		buy.BackgroundColor3 = COLORS.accent;
		buy.AutoButtonColor = true;
		buy.TextColor3 = COLORS.textOnAccent;
		buy.FontFace = uiFont(Enum.FontWeight.Heavy);
		buy.TextSize = 15;
		const bc = new Instance("UICorner");
		bc.CornerRadius = new UDim(0, 8);
		bc.Parent = buy;
		buy.Parent = panel;
		buy.Activated.Connect(() => {
			if (pending || frozen() || !buy.Active) return;
			pending = true;
			refresh();
			net.buyUpgrade(id);
			task.delay(3, () => {
				if (!pending) return;
				pending = false;
				refresh();
			});
		});

		refreshers.push(() => {
			const level = math.clamp(attrNumber(player, upgradeAttr(id)), 0, upgrade.levels.size());
			const scrap = attrNumber(player, PLAYER_ATTR.scrap);
			name.Text = `${upgrade.displayName}  Lv ${level}/${upgrade.levels.size()}`;
			if (level >= upgrade.levels.size()) {
				detail.Text = `${effectText(id, upgrade.levels[level - 1].value)} (max)`;
				buy.Text = "MAX";
				buy.Active = false;
				buy.BackgroundTransparency = 0.6;
				return;
			}
			const upcoming = upgrade.levels[level];
			// Slice 8: the guide's price for the first level, as the server published it.
			const guide = player.GetAttribute(FIRST_SESSION_ATTR.upgradeCost);
			const cost = upgradeCost(id, level, upcoming.cost, typeIs(guide, "number") ? guide : undefined);
			detail.Text = `next: ${effectText(id, upcoming.value)}`;
			buy.Text = `${cost} SCRAP`;
			// The server refuses BuyUpgrade while the economy is frozen, with no answer.
			const usable = scrap >= cost && !pending && !frozen();
			buy.Active = usable;
			buy.BackgroundTransparency = usable ? 0 : 0.6;
		});
	});

	function refresh(): void {
		for (const r of refreshers) r();
		if (frozen()) status.Text = "Upgrades are paused on this account";
	}
	registerMenu({
		id: "upgrades",
		order: 10,
		label: "UPGRADES",
		panel,
		place: "left",
		onOpen: () => {
			status.Text = "";
			refresh();
		},
	});
	player.GetAttributeChangedSignal(PLAYER_ATTR.scrap).Connect(refresh);
	player.GetAttributeChangedSignal(PLAYER_ATTR.frozen).Connect(() => {
		status.Text = "";
		refresh();
	});
	for (const id of UPGRADE_IDS) player.GetAttributeChangedSignal(upgradeAttr(id)).Connect(refresh);
	player.GetAttributeChangedSignal(FIRST_SESSION_ATTR.upgradeCost).Connect(refresh);
	net.onUpgradeResult((id, ok, reason) => {
		pending = false;
		const upgrade = UPGRADES[id as UpgradeId];
		const name = upgrade !== undefined ? upgrade.displayName : id;
		status.Text = ok
			? `${name} upgraded`
			: reason === "not_enough_scrap"
				? `Not enough Scrap for ${name}`
				: `${name} is at its top level`;
		refresh();
	});
	refresh();
}
