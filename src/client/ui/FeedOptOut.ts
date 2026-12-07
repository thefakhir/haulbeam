// The rare-catch feed's name setting on the Settings screen's Social page (slice 13): one button
// that turns "show my name" on or off, and a line saying what it does. It is always there, even
// where this player's own feed is hidden by policy: it controls what other players see.
import { Players } from "@rbxts/services";
import { FEED_ATTR } from "shared/feed/contract";
import { SETTINGS_PAGE_TITLES } from "shared/ui/credits";
import { whenSettings } from "./Settings";
import { button, COLORS, TYPE_SIZE, uiFont } from "./theme";

function buildSocialPage(content: ScrollingFrame, save: (optOut: boolean) => void): void {
	const player = Players.LocalPlayer;
	const toggle = button("FeedNameToggle", "", "secondary", content);
	toggle.Size = UDim2.fromOffset(300, 48);
	toggle.TextSize = TYPE_SIZE.body;
	toggle.LayoutOrder = 1;

	const note = new Instance("TextLabel");
	note.Name = "FeedNameNote";
	note.BackgroundTransparency = 1;
	note.Text =
		'When you reboot an Epic or Legendary bot, every server sees a line about it. Turn your name off to show "A pilot" instead.';
	note.TextSize = TYPE_SIZE.label;
	note.FontFace = uiFont(Enum.FontWeight.Regular);
	note.TextColor3 = COLORS.textSecondary;
	note.TextWrapped = true;
	note.TextXAlignment = Enum.TextXAlignment.Left;
	note.AutomaticSize = Enum.AutomaticSize.Y;
	note.Size = new UDim2(1, 0, 0, 0);
	note.LayoutOrder = 2;
	note.Parent = content;

	const optedOut = (): boolean => player.GetAttribute(FEED_ATTR.optOut) === true;
	const label = (optOut: boolean) => {
		toggle.Text = optOut ? "NAME IN FEED: OFF" : "NAME IN FEED: ON";
	};
	toggle.Activated.Connect(() => {
		const wanted = !optedOut();
		save(wanted);
		label(wanted);
	});
	player.GetAttributeChangedSignal(FEED_ATTR.optOut).Connect(() => label(optedOut()));
	label(optedOut());
}

/** Adds the Social page with the name setting to the Settings screen once it exists. */
export function createFeedOptOut(save: (optOut: boolean) => void): void {
	whenSettings((s) => s.addPage("social", SETTINGS_PAGE_TITLES.social, (content) => buildSocialPage(content, save)));
}
