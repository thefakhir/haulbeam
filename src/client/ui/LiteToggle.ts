// The Lite setting on the Settings screen's Display page: one button that cycles the saved
// setting AUTO -> ON -> OFF, and a line saying what Lite does. AUTO turns Lite on by itself when
// the frame rate stays low (controllers/LiteMode.ts).
import { Players } from "@rbxts/services";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { nextLiteSetting } from "shared/fleet/perf";
import { LiteSetting, isLiteSetting } from "shared/profile/schema";
import { SETTINGS_PAGE_TITLES } from "shared/ui/credits";
import { whenSettings } from "./Settings";
import { button, COLORS, TYPE_SIZE, uiFont } from "./theme";

function buildDisplayPage(content: ScrollingFrame, save: (mode: LiteSetting) => void): void {
	const player = Players.LocalPlayer;
	const toggle = button("LiteToggle", "", "secondary", content);
	toggle.Size = UDim2.fromOffset(220, 48);
	toggle.TextSize = TYPE_SIZE.body;
	toggle.LayoutOrder = 1;

	const note = new Instance("TextLabel");
	note.Name = "LiteNote";
	note.BackgroundTransparency = 1;
	note.Text = "Lite turns off bloom, glass, beam motes and some effects so the game runs faster. AUTO turns it on when the frame rate stays low.";
	note.TextSize = TYPE_SIZE.label;
	note.FontFace = uiFont(Enum.FontWeight.Regular);
	note.TextColor3 = COLORS.textSecondary;
	note.TextWrapped = true;
	note.TextXAlignment = Enum.TextXAlignment.Left;
	note.AutomaticSize = Enum.AutomaticSize.Y;
	note.Size = new UDim2(1, 0, 0, 0);
	note.LayoutOrder = 2;
	note.Parent = content;

	const current = (): LiteSetting => {
		const v = player.GetAttribute(PLAYER_ATTR.lite);
		return isLiteSetting(v) ? v : "auto";
	};
	const label = (mode: LiteSetting) => {
		toggle.Text = `LITE: ${mode.upper()}`;
	};
	toggle.Activated.Connect(() => {
		const mode = nextLiteSetting(current());
		save(mode);
		label(mode);
	});
	player.GetAttributeChangedSignal(PLAYER_ATTR.lite).Connect(() => label(current()));
	label(current());
}

/** Adds the Display page with the Lite button to the Settings screen once it exists. */
export function createLiteToggle(save: (mode: LiteSetting) => void): void {
	whenSettings((s) => s.addPage("display", SETTINGS_PAGE_TITLES.display, (content) => buildDisplayPage(content, save)));
}
