// The rare-catch feed's name setting on the Settings screen's Social page (slice 13): one button
// that turns "show my name" on or off, and a line saying what it does. It is always there, even
// where this player's own feed is hidden by policy: it controls what other players see.
import { Players } from "@rbxts/services";
import { FEED_ATTR } from "shared/feed/contract";
import { OptOutLabel, OptOutToggle } from "shared/feed/optOutToggle";
import { SETTINGS_PAGE_TITLES } from "shared/ui/credits";
import { whenSettings } from "./Settings";
import { button, COLORS, TYPE_SIZE, uiFont } from "./theme";

const LABELS: { readonly [K in OptOutLabel]: string } = {
	on: "NAME IN FEED: ON",
	off: "NAME IN FEED: OFF",
	saving: "NAME IN FEED: SAVING...",
};
/** Seconds between checks for a choice the server has not saved yet. */
const UPDATE_SECONDS = 0.25;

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

	// The label follows the saved value only; OptOutToggle re-sends a choice the server dropped.
	const optedOut = (): boolean => player.GetAttribute(FEED_ATTR.optOut) === true;
	const toggleState = new OptOutToggle();
	const refresh = (send: boolean | undefined) => {
		if (send !== undefined) save(send);
		toggle.Text = LABELS[toggleState.label(optedOut())];
	};
	toggle.Activated.Connect(() => refresh(toggleState.tap(optedOut(), os.clock())));
	player.GetAttributeChangedSignal(FEED_ATTR.optOut).Connect(() => refresh(toggleState.update(optedOut(), os.clock())));
	refresh(undefined);
	task.spawn(() => {
		while (toggle.Parent) {
			task.wait(UPDATE_SECONDS);
			refresh(toggleState.update(optedOut(), os.clock()));
		}
	});
}

/** Adds the Social page with the name setting to the Settings screen once it exists. */
export function createFeedOptOut(save: (optOut: boolean) => void): void {
	whenSettings((s) => s.addPage("social", SETTINGS_PAGE_TITLES.social, (content) => buildSocialPage(content, save)));
}
