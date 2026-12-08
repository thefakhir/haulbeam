// Fades bots and wrecks that block the view: every frame, any bot on a dock, the towed wreck or a
// drifting wreck whose box lies between the camera and the character's head turns see-through
// (LocalTransparencyModifier VIEW_FADE, shared/look/viewFade) on this client only, and comes back
// once it is clear. The towed wreck trails behind the character, so walking away from the camera
// (the camera following behind) puts it right in front of the lens. On unless the player turned "Fade bots that block the view" off
// (Settings, Display; saved with the profile as the FadeBots attribute).
import { Players, RunService, Workspace } from "@rbxts/services";
import { DOCKS_FOLDER, PLAYER_ATTR, PLOT_BOTS_FOLDER } from "shared/fleet/contract";
import { VIEW_FADE_MARGIN, fadedModifier, segmentHitsBox } from "shared/look/viewFade";
import { PHYSICAL_WRECKS_FOLDER, TOW_ATTR } from "shared/tow/contract";

/** The client's drift copies of free wrecks (controllers/WreckDrift). */
const LOCAL_WRECKS_FOLDER = "HaulbeamLocalWrecks";
/** Studs beyond the camera-to-head distance within which a bot is checked at all. */
const NEAR_SLACK = 16;

/** A thing that can block the view: its box, and the parts that fade with it. */
interface Blocker {
	readonly key: Instance;
	readonly cframe: CFrame;
	readonly size: Vector3;
}

function partsOf(root: Instance): Array<BasePart> {
	const out = new Array<BasePart>();
	if (root.IsA("BasePart")) out.push(root);
	for (const d of root.GetDescendants()) if (d.IsA("BasePart")) out.push(d);
	return out;
}

function toVec(v: Vector3) {
	return { x: v.X, y: v.Y, z: v.Z };
}

function blocks(eye: Vector3, head: Vector3, b: Blocker): boolean {
	const a = b.cframe.PointToObjectSpace(eye);
	const c = b.cframe.PointToObjectSpace(head);
	return segmentHitsBox(toVec(a), toVec(c), toVec(b.size.div(2)), VIEW_FADE_MARGIN);
}

/** Bots on every dock with a pivot within `range` of the eye. */
function nearBots(eye: Vector3, range: number, out: Array<Blocker>): void {
	const docks = Workspace.FindFirstChild(DOCKS_FOLDER);
	if (docks === undefined) return;
	for (const plot of docks.GetChildren()) {
		const folder = plot.FindFirstChild(PLOT_BOTS_FOLDER);
		if (folder === undefined) continue;
		for (const m of folder.GetChildren()) {
			if (!m.IsA("Model") || m.GetPivot().Position.sub(eye).Magnitude > range) continue;
			const [cframe, size] = m.GetBoundingBox();
			out.push({ key: m, cframe, size });
		}
	}
}

/** The towed (physical) wrecks, except one flying to its pad, and visible drifting wrecks. */
function wrecks(eye: Vector3, range: number, out: Array<Blocker>): void {
	for (const name of [PHYSICAL_WRECKS_FOLDER, LOCAL_WRECKS_FOLDER]) {
		const folder = Workspace.FindFirstChild(name);
		if (folder === undefined) continue;
		for (const p of folder.GetChildren()) {
			if (!p.IsA("BasePart") || p.GetAttribute(TOW_ATTR.dockTarget) !== undefined) continue;
			if (p.Position.sub(eye).Magnitude > range) continue;
			out.push({ key: p, cframe: p.CFrame, size: p.Size });
		}
	}
}

export function startViewFade(): void {
	const player = Players.LocalPlayer;
	/** What is faded now, with its parts, so it can be undone when clear or removed. */
	let faded = new Map<Instance, Array<BasePart>>();

	const apply = (parts: ReadonlyArray<BasePart>, blocking: boolean) => {
		for (const p of parts) {
			const want = fadedModifier(blocking, p.LocalTransparencyModifier);
			if (want !== p.LocalTransparencyModifier) p.LocalTransparencyModifier = want;
		}
	};

	RunService.RenderStepped.Connect(() => {
		const camera = Workspace.CurrentCamera;
		const head = player.Character?.FindFirstChild("Head");
		const on = player.GetAttribute(PLAYER_ATTR.fadeBots) !== false;
		const now = new Map<Instance, Array<BasePart>>();
		if (on && camera !== undefined && head !== undefined && head.IsA("BasePart")) {
			const eye = camera.CFrame.Position;
			const target = head.Position;
			const range = eye.sub(target).Magnitude + NEAR_SLACK;
			const candidates = new Array<Blocker>();
			wrecks(eye, range, candidates);
			nearBots(eye, range, candidates);
			for (const b of candidates) {
				if (!blocks(eye, target, b)) continue;
				const parts = faded.get(b.key) ?? partsOf(b.key);
				apply(parts, true);
				now.set(b.key, parts);
			}
		}
		for (const [key, parts] of faded) if (!now.has(key)) apply(parts, false);
		faded = now;
	});
}
