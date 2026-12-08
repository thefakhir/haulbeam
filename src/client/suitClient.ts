// The space suit on the client: the "Wear space suit" button on the Settings screen's Suit page,
// and the Lite look of every suit in view. The client never adds or removes a suit: the server
// dresses each character from its wearer's saved setting, so everyone sees the same choice.
//
// Lite belongs to the viewer: with Lite on, this client draws every suit simpler (shared/suit/rig
// SuitLitePolicy): the visor as flat dark paint, the small details (helmet strip, belt, cuff,
// boots) hidden, and the shoulder lamp's light off. Nothing of this is sent to the server.
import { Players, ReplicatedStorage } from "@rbxts/services";
import { ART_MODELS } from "shared/generated/art";
import { findPart, styleForPart } from "shared/art/style";
import { SUIT_ATTR, SUIT_REMOTE, SuitToggle, SuitToggleLabel } from "shared/suit/setting";
import { SUIT_LAMP_NAME, SUIT_LITE_ATTR, SUIT_MODEL_NAME } from "shared/suit/rig";
import { REMOTES_FOLDER } from "shared/tow/contract";
import { SETTINGS_PAGE_TITLES } from "shared/ui/credits";
import { LiteMode } from "./controllers/LiteMode";
import { whenSettings } from "./ui/Settings";
import { button, COLORS, TYPE_SIZE, uiFont } from "./ui/theme";

const LABELS: { readonly [K in SuitToggleLabel]: string } = {
	on: "WEAR SPACE SUIT: ON",
	off: "WEAR SPACE SUIT: OFF",
	saving: "WEAR SPACE SUIT: SAVING...",
};
/** Seconds between label checks while a tap waits for the server. */
const UPDATE_SECONDS = 0.25;

function suitRemote(): RemoteEvent | undefined {
	const folder = ReplicatedStorage.WaitForChild(REMOTES_FOLDER, 30);
	const remote = folder?.WaitForChild(SUIT_REMOTE, 30);
	return remote !== undefined && remote.IsA("RemoteEvent") ? remote : undefined;
}

function buildSuitPage(content: ScrollingFrame, send: (on: boolean) => void): void {
	const player = Players.LocalPlayer;
	const toggle = button("SuitToggle", "", "secondary", content);
	toggle.Size = UDim2.fromOffset(320, 48);
	toggle.TextSize = TYPE_SIZE.body;
	toggle.LayoutOrder = 1;

	const note = new Instance("TextLabel");
	note.Name = "SuitNote";
	note.BackgroundTransparency = 1;
	note.Text =
		"Wear a space suit over your avatar: helmet, life-support pack and shoulder lamps. Other players see your choice.";
	note.TextSize = TYPE_SIZE.label;
	note.FontFace = uiFont(Enum.FontWeight.Regular);
	note.TextColor3 = COLORS.textSecondary;
	note.TextWrapped = true;
	note.TextXAlignment = Enum.TextXAlignment.Left;
	note.AutomaticSize = Enum.AutomaticSize.Y;
	note.Size = new UDim2(1, 0, 0, 0);
	note.LayoutOrder = 2;
	note.Parent = content;

	const saved = (): boolean => player.GetAttribute(SUIT_ATTR) !== false;
	const state = new SuitToggle();
	const refresh = () => {
		toggle.Text = LABELS[state.label(saved(), os.clock())];
	};
	toggle.Activated.Connect(() => {
		send(state.tap(saved(), os.clock()));
		refresh();
	});
	player.GetAttributeChangedSignal(SUIT_ATTR).Connect(refresh);
	refresh();
	task.spawn(() => {
		while (toggle.Parent) {
			task.wait(UPDATE_SECONDS);
			refresh();
		}
	});
}

const SUIT_PARTS = ART_MODELS.suit_kit.parts;

function styleSuit(suit: Instance, lite: boolean): void {
	for (const d of suit.GetDescendants()) {
		if (d.IsA("SpotLight") && d.Name === SUIT_LAMP_NAME) d.Enabled = !lite;
		if (!d.IsA("BasePart")) continue;
		const policy = d.GetAttribute(SUIT_LITE_ATTR);
		// Transparency, not LocalTransparencyModifier: the camera scripts rewrite that one every
		// frame on the local character. A change made here stays on this client.
		if (policy === "hide") d.Transparency = lite ? 1 : 0;
		else if (policy === "flat") {
			const spec = findPart(SUIT_PARTS, d.Name);
			if (spec === undefined) continue;
			const style = styleForPart(spec, lite);
			d.Material = Enum.Material[style.material];
			d.Color = Color3.fromHex(style.colorHex);
			d.Transparency = style.transparency;
		}
	}
}

function watchCharacter(character: Model, lite: LiteMode): void {
	const styleIfSuit = (child: Instance) => {
		if (child.Name !== SUIT_MODEL_NAME) return;
		styleSuit(child, lite.isLite());
		// Parts that replicate after the model itself.
		child.DescendantAdded.Connect(() => styleSuit(child, lite.isLite()));
	};
	for (const child of character.GetChildren()) styleIfSuit(child);
	character.ChildAdded.Connect(styleIfSuit);
}

function watchPlayer(player: Player, lite: LiteMode): void {
	if (player.Character !== undefined) watchCharacter(player.Character, lite);
	player.CharacterAdded.Connect((c) => watchCharacter(c, lite));
}

export function startSuitClient(lite: LiteMode): void {
	let remote: RemoteEvent | undefined;
	task.spawn(() => (remote = suitRemote()));
	whenSettings((s) =>
		s.addPage("suit", SETTINGS_PAGE_TITLES.suit, (content) => buildSuitPage(content, (on) => remote?.FireServer(on))),
	);

	for (const player of Players.GetPlayers()) watchPlayer(player, lite);
	Players.PlayerAdded.Connect((p) => watchPlayer(p, lite));
	lite.onChange((on) => {
		for (const player of Players.GetPlayers()) {
			const suit = player.Character?.FindFirstChild(SUIT_MODEL_NAME);
			if (suit !== undefined) styleSuit(suit, on);
		}
	});
}
