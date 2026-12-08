// Wires the slice-12 client: the Salvage Drive meter on the HUD and the beacon's scrolling names
// and Bonus Storm sparks. Read-only: the server counts every tow and runs the storm.
import { Players, ReplicatedStorage } from "@rbxts/services";
import { DRIVE_FOLDER } from "shared/drive/contract";
import { ATTR_READY } from "shared/tow/contract";
import { startDriveBeacon } from "./controllers/DriveBeacon";
import { createDriveMeter } from "./ui/DriveMeter";

export function startDriveClient(): void {
	const player = Players.LocalPlayer;
	task.spawn(() => {
		while (player.GetAttribute(ATTR_READY) !== true) player.GetAttributeChangedSignal(ATTR_READY).Wait();
		const folder = ReplicatedStorage.WaitForChild(DRIVE_FOLDER);
		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamDriveHud";
		gui.ResetOnSpawn = false;
		gui.IgnoreGuiInset = false;
		gui.Parent = player.WaitForChild("PlayerGui");
		createDriveMeter(gui, folder);
		startDriveBeacon(folder);
	});
}
