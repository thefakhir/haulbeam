// Wires the slice-2 client: the dock look (reboot reveal, idles, the docked wreck's flight),
// fading bots that block the camera, Lite mode, the Scrap counter, the offline claim screen, the
// MY DOCK panel (evict) and the Lite and fade settings (on the Settings screen's Display page).
// UI waits for Ready, like the slice-1 client; the dock look starts at once because docks are
// part of the world.
import { Players } from "@rbxts/services";
import { ATTR_READY } from "shared/tow/contract";
import { startDockFlight } from "./controllers/DockFlight";
import { startFleetView } from "./controllers/FleetView";
import { LiteMode, startLiteMode } from "./controllers/LiteMode";
import { startViewFade } from "./controllers/ViewFade";
import { createFleetNet } from "./net/fleetNet";
import { createDockPanel } from "./ui/DockPanel";
import { createLiteToggle } from "./ui/LiteToggle";
import { createOfflineClaim } from "./ui/OfflineClaim";
import { createScrapCounter } from "./ui/ScrapCounter";

/** Starts the slice-2 client and returns Lite mode, which later slices' visuals follow. */
export function startFleetClient(): LiteMode {
	const player = Players.LocalPlayer;
	const net = createFleetNet();
	const lite = startLiteMode(net);
	startFleetView(lite);
	startDockFlight();
	startViewFade();

	task.spawn(() => {
		while (player.GetAttribute(ATTR_READY) !== true) player.GetAttributeChangedSignal(ATTR_READY).Wait();
		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamFleetHud";
		gui.ResetOnSpawn = false;
		gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
		gui.Parent = player.WaitForChild("PlayerGui");
		createScrapCounter(gui);
		createOfflineClaim(gui, net.claimOffline);
		createLiteToggle(net.setLite, net.setFadeBots);
		createDockPanel(gui, net);
	});
	return lite;
}
