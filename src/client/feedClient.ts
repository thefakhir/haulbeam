// Wires the rare-catch feed client (slice 13): the feed panel and the Social settings page.
// Like the other HUD pieces it waits for Ready; the panel stays hidden until the server says
// this player may see the feed.
import { Players } from "@rbxts/services";
import { ATTR_READY } from "shared/tow/contract";
import { createFeedNet } from "./net/feedNet";
import { createFeedOptOut } from "./ui/FeedOptOut";
import { createRareFeedPanel } from "./ui/RareFeed";

export function startFeedClient(): void {
	const player = Players.LocalPlayer;
	const net = createFeedNet();
	task.spawn(() => {
		while (player.GetAttribute(ATTR_READY) !== true) player.GetAttributeChangedSignal(ATTR_READY).Wait();
		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamFeed";
		gui.ResetOnSpawn = false;
		gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
		// Below the main HUD (HaulbeamHud, 1), so the BEAM button draws and takes taps over the feed.
		gui.DisplayOrder = 0;
		gui.Parent = player.WaitForChild("PlayerGui");
		const panel = createRareFeedPanel(gui, net.click);
		net.onUpdate((allowed, lines) => panel.set(allowed, lines));
		createFeedOptOut(net.setOptOut);
	});
}
