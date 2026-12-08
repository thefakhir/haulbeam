// PhotoStage, client side (slice 11b, TEST only): once the server has built the stage and posed
// this player (the PhotoStage player attribute, set only for the owner joining TEST with
// {"photo": 1}), hold the hero frame's fixed camera, show the beam from the held emitter to the
// Strider's chest, raise the avatar's arm, give the staged bots their rarity look and hide the HUD,
// so the developer can take the in-game thumbnail. Lighting stays the game's own Dock
// Ring look (ZoneLook), so the shot is honest. Nothing happens for anyone else.
import { Players, RunService, StarterGui, Workspace } from "@rbxts/services";
import { PulseBudget } from "shared/collection/looks";
import { BOT_ATTR, PART_SLOT_ATTR } from "shared/fleet/contract";
import { PHOTO_ATTR, PHOTO_GRIP, PHOTO_LAYOUT, PHOTO_STAGE_PREFIX, STAGE_ORIGIN } from "shared/photo/stage";
import { createBeamFx } from "./BeamFx";
import { applyRarityLook } from "./RarityLook";

const RENDER_NAME = "HaulbeamPhotoCamera";
/** Beam tension in the shot: slack enough to stay cyan (the hero frame's 0.35 to 0.45). */
const SHOT_TENSION = 0.4;
/** The pose (bible 8): arm raised toward the Strider, leaning back against the pull. */
const ARM_RAISE = math.rad(110);
const LEAN_BACK = math.rad(12);

function cameraFrame(): CFrame {
	const c = PHOTO_LAYOUT.camera;
	const o = new Vector3(STAGE_ORIGIN.x, STAGE_ORIGIN.y, STAGE_ORIGIN.z);
	const eye = new Vector3(c.position.x, c.position.y, c.position.z).add(o);
	const at = new Vector3(c.lookAt.x, c.lookAt.y, c.lookAt.z).add(o);
	// A positive roll turns the camera counter-clockwise about its view axis, so the horizon
	// tilts clockwise on screen (bible 8).
	return CFrame.lookAt(eye, at).mul(CFrame.Angles(0, 0, math.rad(c.rollDeg)));
}

function hideHud(player: Player): void {
	pcall(() => StarterGui.SetCoreGuiEnabled(Enum.CoreGuiType.All, false));
	const gui = player.WaitForChild("PlayerGui");
	const off = (g: Instance) => {
		if (g.IsA("ScreenGui")) g.Enabled = false;
	};
	for (const g of gui.GetChildren()) off(g);
	gui.ChildAdded.Connect(off);
}

/** A body joint: a Motor6D, or the AnimationConstraint that Roblox's newer avatar rigs use in its
 *  place (with the same name). Both take the pose through Transform. */
type Joint = Motor6D | AnimationConstraint;

/** Joint offsets for the pose, R15 first, then R6. */
function poseJoints(character: Model): Array<[Joint, CFrame]> {
	const out = new Array<[Joint, CFrame]>();
	const find = (part: string, joint: string): Joint | undefined => {
		const m = character.FindFirstChild(part)?.FindFirstChild(joint);
		return m !== undefined && (m.IsA("Motor6D") || m.IsA("AnimationConstraint")) ? m : undefined;
	};
	const shoulder = find("RightUpperArm", "RightShoulder");
	const waist = find("UpperTorso", "Waist");
	if (shoulder) out.push([shoulder, CFrame.Angles(ARM_RAISE, 0, 0)]);
	if (waist) out.push([waist, CFrame.Angles(LEAN_BACK, 0, 0)]);
	if (out.size() === 0) {
		// R6: the shoulder joint's axis is turned a quarter turn, so the raise is about Z.
		const r6 = find("Torso", "Right Shoulder");
		if (r6) out.push([r6, CFrame.Angles(0, 0, ARM_RAISE)]);
	}
	return out;
}

/**
 * Stops the character's own animation so the pose can hold: disables the default Animate script
 * and stops every playing track. Called every frame, so a track started later (an emote, the
 * game's own poses) is stopped too. Without this the idle animation's Transform wins over the pose.
 */
function stillAnimations(character: Model): void {
	const animate = character.FindFirstChild("Animate");
	if (animate !== undefined && animate.IsA("LocalScript") && animate.Enabled) animate.Enabled = false;
	const animator = character.FindFirstChildOfClass("Humanoid")?.FindFirstChildOfClass("Animator");
	if (animator === undefined) return;
	for (const track of animator.GetPlayingAnimationTracks()) track.Stop(0);
}

function lookUpStage(player: Player): Model | undefined {
	const s = Workspace.WaitForChild(`${PHOTO_STAGE_PREFIX}${player.UserId}`, 30);
	return s !== undefined && s.IsA("Model") ? s : undefined;
}

function dressBots(stage: Model): void {
	const budget = new PulseBudget();
	for (const m of stage.GetChildren()) {
		if (!m.IsA("Model") || m.GetAttribute(BOT_ATTR.rarity) === undefined) continue;
		const parts = m.GetDescendants().filter((d): d is BasePart => d.IsA("BasePart") && d.GetAttribute(PART_SLOT_ATTR) !== undefined);
		// The shot is the full look, whatever this client's Lite setting.
		applyRarityLook(m, parts, false, budget);
	}
}

function run(player: Player): void {
	const stage = lookUpStage(player);
	if (stage === undefined) {
		warn("[Haulbeam] photo stage: the stage did not arrive");
		return;
	}
	hideHud(player);
	dressBots(stage);
	const camera = Workspace.CurrentCamera;
	const frame = cameraFrame();
	RunService.BindToRenderStep(RENDER_NAME, Enum.RenderPriority.Camera.Value + 1, () => {
		const cam = Workspace.CurrentCamera ?? camera;
		if (cam === undefined) return;
		cam.CameraType = Enum.CameraType.Scriptable;
		cam.FieldOfView = PHOTO_LAYOUT.camera.fovDeg;
		cam.CFrame = frame;
	});

	const beam = createBeamFx(() => {
		const root = player.Character?.FindFirstChild("HumanoidRootPart");
		return root !== undefined && root.IsA("BasePart") ? root : undefined;
	});
	RunService.Stepped.Connect(() => {
		const character = player.Character;
		if (character === undefined) return;
		// Stepped runs after the Animator has stepped, so with the tracks stopped this Transform
		// is what renders.
		stillAnimations(character);
		for (const [joint, cf] of poseJoints(character)) joint.Transform = cf;
		const grip = stage.FindFirstChild(PHOTO_GRIP, true);
		if (grip !== undefined && grip.IsA("Attachment")) {
			beam.show(grip);
			beam.setTension(SHOT_TENSION, false);
		}
	});
	print("[Haulbeam] photo stage: camera fixed, HUD hidden; take the screenshot");
}

/** Starts the controller. It waits quietly for the server's PhotoStage attribute. */
export function startPhotoStage(): void {
	const player = Players.LocalPlayer;
	let started = false;
	const check = () => {
		if (started || player.GetAttribute(PHOTO_ATTR) !== true) return;
		started = true;
		task.spawn(run, player);
	};
	player.GetAttributeChangedSignal(PHOTO_ATTR).Connect(check);
	check();
}
