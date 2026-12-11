// The docked wreck's flight: when a dock lands, the server anchors the towed wreck and gives it
// a DockTarget (the pad its bot reboots on). This client moves its own view of the wreck along
// shared/fleet/rebootLook's dockFlightPlan: over the pad, down until it rests on the pad top, then
// a fade while the bot's parts fly in (FleetView). A wreck docked far from its pad drops onto the
// deck under it and lifts away as it fades. The server removes the part once the flight is over
// (DOCK_FLIGHT_SECONDS). Local only: the server's part never moves.
import { Players, TweenService, Workspace } from "@rbxts/services";
import { FlightLeg, FlightPoint, dockFlightPlan } from "shared/fleet/rebootLook";
import { DOCK_FLIGHT_LIFT, PHYSICAL_WRECKS_FOLDER, TOW_ATTR } from "shared/tow/contract";

/** Studs below the wreck the deck is looked for, at a far bay. */
const FLOOR_PROBE_STUDS = 30;

function easing(kind: FlightLeg["kind"]): [Enum.EasingStyle, Enum.EasingDirection] {
	if (kind === "fly") return [Enum.EasingStyle.Quad, Enum.EasingDirection.Out];
	if (kind === "settle") return [Enum.EasingStyle.Back, Enum.EasingDirection.Out];
	return [Enum.EasingStyle.Sine, Enum.EasingDirection.In];
}

/** The deck under a wreck docked far from its pad (wrecks and characters ignored). */
function floorUnder(part: BasePart): number | undefined {
	const params = new RaycastParams();
	params.FilterType = Enum.RaycastFilterType.Exclude;
	const exclude: Array<Instance> = [part];
	const folder = part.Parent;
	if (folder !== undefined) exclude.push(folder);
	for (const p of Players.GetPlayers()) if (p.Character) exclude.push(p.Character);
	params.FilterDescendantsInstances = exclude;
	const hit = Workspace.Raycast(part.Position, new Vector3(0, -FLOOR_PROBE_STUDS, 0), params);
	return hit?.Position.Y;
}

/** Half the wreck's height: its look parts' lowest point under its centre, else half its box. */
function halfHeight(part: BasePart): number {
	let low = part.Position.Y - part.Size.Y / 2;
	for (const d of part.GetDescendants()) {
		if (d.IsA("BasePart")) low = math.min(low, d.Position.Y - d.Size.Y / 2);
	}
	return math.max(0.5, part.Position.Y - low);
}

function fly(part: BasePart, target: CFrame): void {
	const from: FlightPoint = { x: part.Position.X, y: part.Position.Y, z: part.Position.Z };
	const to: FlightPoint = { x: target.X, y: target.Y, z: target.Z };
	const plan = dockFlightPlan(from, to, DOCK_FLIGHT_LIFT, halfHeight(part), floorUnder(part));
	const ownTurn = part.CFrame.Rotation;
	const padTurn = target.Rotation;
	// The look parts are welded to the hitbox and move with it; they fade out in the last leg.
	const looks = part.GetDescendants().filter((d): d is BasePart => d.IsA("BasePart"));
	task.spawn(() => {
		for (const leg of plan) {
			if (part.Parent === undefined) return;
			const [style, direction] = easing(leg.kind);
			const info = new TweenInfo(leg.seconds, style, direction);
			const turn = leg.facePad ? padTurn : ownTurn;
			const cf = new CFrame(leg.to.x, leg.to.y, leg.to.z).mul(turn);
			TweenService.Create(part, info, { CFrame: cf }).Play();
			if (leg.kind === "fade") {
				TweenService.Create(part, info, { LocalTransparencyModifier: 1 }).Play();
				for (const d of looks) TweenService.Create(d, info, { LocalTransparencyModifier: 1 }).Play();
			}
			task.wait(leg.seconds);
		}
	});
}

function watch(child: Instance): void {
	if (!child.IsA("BasePart")) return;
	let started = false;
	const start = () => {
		const target = child.GetAttribute(TOW_ATTR.dockTarget);
		if (started || !typeIs(target, "CFrame")) return;
		started = true;
		fly(child, target);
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
