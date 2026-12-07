// The Registry terminal on the dock (slice 7): the dock_registry_console mesh, standing across the
// spawn from the Capacitor Rig and facing it, with a ProximityPrompt that opens the Registry
// screen on the client. Before the art has loaded it is a plain box of the mesh's size, so the
// prompt works from the first frame; Boot builds it again once AssetLoader is done (the mesh, or
// AssetLoader's own fallback box when the mesh is pending or failed).
// The client never waits on this model (with streaming it may not be there yet): the HUD button
// opens the Registry too.
import { Workspace } from "@rbxts/services";
import { ART_MODELS } from "shared/generated/art";
import { REGISTRY_PROMPT, REGISTRY_TERMINAL } from "shared/registry/contract";
import { CAPACITOR_RIG_POSITION } from "shared/towserver/rules";
import { spawnArt } from "./AssetLoader";
import { ART_HITBOX_GROUP } from "./World";

const ASSET = "dock_registry_console";
const FALLBACK_COLOR = Color3.fromHex("#E6E2D6");
/** Prompt key: E is the beam and F the Capacitor charge. */
const PROMPT_KEY = Enum.KeyCode.R;
const PROMPT_DISTANCE = 10;

/** The spawn's centre on the deck (World.ts); the terminal's screen faces it. */
const SPAWN_ON_DECK = new Vector3(0, 0, -10);

/**
 * Where the terminal stands: the Capacitor Rig's spot mirrored across the spawn (x = 0), its front
 * (-Z, the screen) turned toward the spawn.
 */
export function terminalCFrame(): CFrame {
	const p = CAPACITOR_RIG_POSITION;
	const at = new Vector3(-p.x, p.y, p.z);
	return CFrame.lookAt(at, new Vector3(SPAWN_ON_DECK.X, at.Y, SPAWN_ON_DECK.Z));
}

function boundsSize(): [Vector3, Vector3] {
	const art = ART_MODELS[ASSET];
	const min = art.boundsMin;
	const max = art.boundsMax;
	const size = new Vector3(math.max(max.x - min.x, 0.2), math.max(max.y - min.y, 0.2), math.max(max.z - min.z, 0.2));
	const centre = new Vector3((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
	return [size, centre];
}

/** The invisible box players stand against (art meshes never collide); it carries the prompt. */
function hitbox(at: CFrame, visible: boolean): Part {
	const [size, centre] = boundsSize();
	const box = new Instance("Part");
	box.Name = "Hitbox";
	box.Size = size;
	box.CFrame = at.mul(new CFrame(centre));
	box.Anchored = true;
	box.CanCollide = true;
	box.CanQuery = false;
	box.CanTouch = false;
	box.CastShadow = false;
	box.CollisionGroup = ART_HITBOX_GROUP;
	box.Color = FALLBACK_COLOR;
	box.Material = Enum.Material.SmoothPlastic;
	box.Transparency = visible ? 0 : 1;
	return box;
}

function prompt(parent: Instance): void {
	const p = new Instance("ProximityPrompt");
	p.Name = REGISTRY_PROMPT;
	p.ActionText = "Open Registry";
	p.ObjectText = "Registry";
	p.KeyboardKeyCode = PROMPT_KEY;
	p.HoldDuration = 0;
	p.MaxActivationDistance = PROMPT_DISTANCE;
	p.RequiresLineOfSight = false;
	p.Parent = parent;
}

/** Builds (or rebuilds) the terminal. Safe to call more than once. */
export function buildRegistryTerminal(): Model {
	Workspace.FindFirstChild(REGISTRY_TERMINAL)?.Destroy();
	const at = terminalCFrame();
	const art = spawnArt(ASSET, at, Workspace);
	const model = art ?? new Instance("Model");
	model.Name = REGISTRY_TERMINAL;
	// Before AssetLoader has run there is no template: the hitbox itself is the visible stand-in.
	const box = hitbox(at, art === undefined);
	box.Parent = model;
	if (art === undefined) {
		model.PrimaryPart = box;
		// Keep the model's pivot at the base centre, like the mesh's, so GetPivot is the same spot.
		box.PivotOffset = box.CFrame.Inverse().mul(at);
		model.Parent = Workspace;
	}
	prompt(box);
	model.SetAttribute("TemplateSource", art === undefined ? "boot_box" : "asset-loader");
	return model;
}
