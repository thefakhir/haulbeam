// Wires the slice-1 client together: drifting wrecks, hold-to-tow input, the beam and the
// "+1" toast. Slice 3 adds tension: each frame of a tow the client computes the same tension as
// the server, tints the beam and passes it to the tension bar. Nothing that takes input or shows UI starts before the server marks the player
// Ready (world built, profile loaded, character spawned).

import { Players, UserInputService } from "@rbxts/services";
import { ATTR_READY, TOW_ATTR } from "shared/tow/contract";
import { tensionOf } from "shared/tow/tension";
import { createBeamFx } from "./controllers/BeamFx";
import { characterRoot, startTowInput } from "./controllers/TowInput";
import { startWreckDrift } from "./controllers/WreckDrift";
import { createTowNet } from "./net/towNet";
import { createBeamButton } from "./ui/BeamButton";
import { createDockToast } from "./ui/DockToast";

/** Slice 3 hooks: the tension view and the overload bzzt (see trainingClient). */
export interface TowHooks {
	/** Every frame while towing: the tension and the wreck's mass band; undefined when not towing. */
	readonly onTension: (tension: number | undefined, band: string) => void;
	readonly onOverload: () => void;
}

function waitForReady(player: Player): void {
	while (player.GetAttribute(ATTR_READY) !== true) {
		player.GetAttributeChangedSignal(ATTR_READY).Wait();
	}
}

export function startTowClient(hooks?: TowHooks): void {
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
		const beam = createBeamFx(characterRoot);
		const input = startTowInput({
			drift,
			beam,
			net: createTowNet(),
			onDocked: () => toast.pop(),
			onOverload: () => hooks?.onOverload(),
			onTowFrame: (wreckId) => {
				const part = wreckId !== undefined ? drift.getPhysicalPart(wreckId) : undefined;
				const root = characterRoot();
				if (part === undefined || root === undefined) {
					hooks?.onTension(undefined, "");
					return;
				}
				// Same formula and numbers as the server (shared/tow/tension, set on the wreck at lock).
				const rope = part.GetAttribute(TOW_ATTR.rope);
				const tolerance = part.GetAttribute(TOW_ATTR.tolerance);
				const band = part.GetAttribute(TOW_ATTR.band);
				if (!typeIs(rope, "number") || !typeIs(tolerance, "number")) return;
				const tension = tensionOf(root.Position.sub(part.Position).Magnitude, rope, tolerance);
				beam.setTension(tension);
				hooks?.onTension(tension, typeIs(band, "string") ? band : "");
			},
		});

		if (UserInputService.TouchEnabled) {
			createBeamButton(gui, input.press, input.release);
		}
	});
}
