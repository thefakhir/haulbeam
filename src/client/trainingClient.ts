// Wires the slice-3 client: the tension bar and overload bzzt (fed by the tow client), the
// Beam Power pop, the Capacitor Rig prompt and the upgrades shop. Like the other clients, no UI
// appears before the server marks the player Ready.
import { Players } from "@rbxts/services";
import { ATTR_READY } from "shared/tow/contract";
import { LiteMode } from "./controllers/LiteMode";
import { createTrainingNet } from "./net/trainingNet";
import { TowHooks } from "./towClient";
import { createBeamPowerPop } from "./ui/BeamPowerPop";
import { createCapacitorPrompt } from "./ui/CapacitorPrompt";
import { TensionView, createTensionView } from "./ui/TensionBar";
import { createUpgradesShop } from "./ui/UpgradesShop";

/** Starts the slice-3 client and returns the hooks the tow client calls. */
export function startTrainingClient(lite: LiteMode): TowHooks {
	const player = Players.LocalPlayer;
	const net = createTrainingNet();
	let view: TensionView | undefined;

	task.spawn(() => {
		while (player.GetAttribute(ATTR_READY) !== true) player.GetAttributeChangedSignal(ATTR_READY).Wait();
		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamTrainingHud";
		gui.ResetOnSpawn = false;
		gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
		gui.Parent = player.WaitForChild("PlayerGui");
		view = createTensionView(gui);
		createBeamPowerPop(gui);
		createCapacitorPrompt(gui, net, lite);
		createUpgradesShop(gui, net);
	});

	return {
		onTension: (tension, band) => view?.update(tension, band),
		onOverload: () => view?.bzzt(),
		isLite: () => lite.isLite(),
	};
}
