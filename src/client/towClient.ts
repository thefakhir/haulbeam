// Wires the slice-1 client together: drifting wrecks, hold-to-tow input, the beam, the "+1"
// toast and (slice 1b) the Settings screen. Nothing that takes input or shows UI starts before the server marks the player
// Ready (world built, profile loaded, character spawned).

import { Players, UserInputService } from "@rbxts/services";
import { ATTR_READY } from "shared/tow/contract";
import { createBeamFx } from "./controllers/BeamFx";
import { characterRoot, startTowInput } from "./controllers/TowInput";
import { startWreckDrift } from "./controllers/WreckDrift";
import { createTowNet } from "./net/towNet";
import { createBeamButton } from "./ui/BeamButton";
import { createDockToast } from "./ui/DockToast";
import { createSettings } from "./ui/Settings";

function waitForReady(player: Player): void {
	while (player.GetAttribute(ATTR_READY) !== true) {
		player.GetAttributeChangedSignal(ATTR_READY).Wait();
	}
}

export function startTowClient(): void {
	const player = Players.LocalPlayer;
	// Wrecks drift for everyone from the start; they are part of the world, not the UI.
	const drift = startWreckDrift();

	task.spawn(() => {
		waitForReady(player);

		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamHud";
		gui.ResetOnSpawn = false;
		gui.IgnoreGuiInset = false;
		gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
		gui.Parent = player.WaitForChild("PlayerGui");

		const toast = createDockToast(gui);
		createSettings(gui);
		const input = startTowInput({
			drift,
			beam: createBeamFx(characterRoot),
			net: createTowNet(),
			onDocked: () => toast.pop(),
		});

		if (UserInputService.TouchEnabled) {
			createBeamButton(gui, input.press, input.release);
		}
	});
}
