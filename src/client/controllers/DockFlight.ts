// The docked wreck's flight: when a dock lands, the server anchors the towed wreck and gives it
// a DockTarget (the pad its bot reboots on). This client moves its own view of the wreck there in
// DOCK_FLIGHT_SECONDS, its look fading out on the way, while the bot's reboot reveal starts; the
// server removes the part once the flight is over. Local only: the server's part never moves.
import { TweenService, Workspace } from "@rbxts/services";
import { DOCK_FLIGHT_SECONDS, PHYSICAL_WRECKS_FOLDER, TOW_ATTR } from "shared/tow/contract";

function fly(part: BasePart, target: CFrame): void {
	const info = new TweenInfo(DOCK_FLIGHT_SECONDS, Enum.EasingStyle.Quad, Enum.EasingDirection.In);
	TweenService.Create(part, info, { CFrame: target, LocalTransparencyModifier: 1 }).Play();
	// The look parts are welded to the hitbox and move with it; they fade out on the way in.
	for (const d of part.GetDescendants()) {
		if (d.IsA("BasePart")) TweenService.Create(d, info, { LocalTransparencyModifier: 1 }).Play();
	}
}

function watch(child: Instance): void {
	if (!child.IsA("BasePart")) return;
	const start = () => {
		const target = child.GetAttribute(TOW_ATTR.dockTarget);
		if (typeIs(target, "CFrame")) fly(child, target);
	};
	child.GetAttributeChangedSignal(TOW_ATTR.dockTarget).Connect(start);
	start();
}

export function startDockFlight(): void {
	task.spawn(() => {
		const folder = Workspace.WaitForChild(PHYSICAL_WRECKS_FOLDER);
		folder.ChildAdded.Connect(watch);
		for (const child of folder.GetChildren()) watch(child);
	});
}
