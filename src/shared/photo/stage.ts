// PhotoStage: a fixed scene for capturing the in-game store thumbnail (bible 8's hero frame,
// played in the real game). TEST only. The developer joins the TEST experience with launch data
// {"photo": 1}; the server builds the stage for that player alone, far from every zone, and poses
// the player's avatar; the client holds a fixed camera, shows the beam and hides the HUD.
//
// Pure: no Roblox services, so Lune specs run it. The layout is the same scene the Blender hero
// frame renders (art/src/hero/hero_frame.py), at its still frame, in stage-local studs. Roblox and
// the three.js mockup share axes (Y up, the camera looks down -Z), so the numbers carry over.
import { Vec3, add, length, scale, sub, vec } from "shared/tow/vec";

/** Player attribute the server sets (true) once the stage is built and the avatar is posed. */
export const PHOTO_ATTR = "PhotoStage";
/** Name of the stage Model in Workspace (one per staged player, suffixed with the UserId). */
export const PHOTO_STAGE_PREFIX = "HaulbeamPhotoStage_";
/** Attachment on the Strider where the beam grips its chest. */
export const PHOTO_GRIP = "PhotoGrip";

// ---------- who may open it ----------

export interface PhotoGateContext {
	readonly flagOn: boolean;
	readonly universeId: number;
	/** The TEST universe ids (content/flags.json5 debugUniverseIds); never PROD. */
	readonly testUniverseIds: ReadonlyArray<number>;
	readonly creatorIsUser: boolean;
	readonly creatorId: number;
	readonly userId: number;
	/** The player's join launch data, already decoded from JSON (undefined if none or bad). */
	readonly launchData: unknown;
}

/** True when the decoded launch data asks for the photo stage: an object with photo = 1. */
export function wantsPhotoStage(launchData: unknown): boolean {
	if (!typeIs(launchData, "table")) return false;
	const photo = (launchData as { photo?: unknown }).photo;
	return photo === 1 || photo === true;
}

/**
 * Whether this player gets the photo stage. Refuses outside the TEST universe (there is no Studio
 * exception: Studio play has no launch data, and Studio is not where the capture happens), when
 * the flag is off, for anyone but the experience's owner, and without the launch data.
 */
export function photoStageAllowed(ctx: PhotoGateContext): boolean {
	if (!ctx.flagOn) return false;
	if (!ctx.testUniverseIds.includes(ctx.universeId)) return false;
	if (!ctx.creatorIsUser || ctx.creatorId <= 0 || ctx.userId !== ctx.creatorId) return false;
	return wantsPhotoStage(ctx.launchData);
}

// ---------- where it stands ----------

/**
 * Stage origin in world space: west of every zone (zones run along +Z from the origin and are at
 * most 200 studs wide), so the zone access check never moves the posed avatar, and far enough
 * that streaming keeps the stage away from other players.
 */
export const STAGE_ORIGIN: Vec3 = vec(-1500, 0, 0);

/** A model placed on the stage: base centre at `position`, rotated by three.js-style XYZ Euler angles. */
export interface StagePiece {
	/** A bot id (content/bots.json5) or an art model key. */
	readonly asset: string;
	readonly position: Vec3;
	/** Euler angles in radians, applied X then Y then Z in the parent frame (CFrame.Angles order). */
	readonly rotation: Vec3;
	/** The height the model is scaled to, in studs. */
	readonly height: number;
	/** Rarity tier to show (bots only). */
	readonly rarity?: string;
}

export interface PhotoCamera {
	readonly position: Vec3;
	readonly lookAt: Vec3;
	/** Roll after the look-at, degrees; positive tilts the horizon clockwise on screen. */
	readonly rollDeg: number;
	/** Vertical field of view, degrees (Roblox's Camera.FieldOfView is vertical too). */
	readonly fovDeg: number;
}

export interface PhotoLayout {
	readonly camera: PhotoCamera;
	/** Where the avatar's feet go and which way it faces (yaw, radians; see avatarYaw). */
	readonly avatarFeet: Vec3;
	readonly avatarYaw: number;
	readonly strider: StagePiece;
	/** The beam's grip on the Strider, as a fraction of its height up and forward from its base. */
	readonly gripUp: number;
	readonly gripForward: number;
	readonly background: ReadonlyArray<StagePiece>;
	/** Pads with a docked bot each, far left. */
	readonly docked: ReadonlyArray<StagePiece>;
	readonly pads: ReadonlyArray<StagePiece>;
	/** Deck tiles: centre positions of the dock_platform strip (top at y = 0). */
	readonly deckTiles: ReadonlyArray<Vec3>;
	readonly deckTileSize: Vec3;
	/** Warm bounce under the Strider and the beam's cyan rim near the avatar (stage-local). */
	readonly goldLight: Vec3;
	readonly rimLight: Vec3;
}

const T = 2; // the mockup's still frame
const STRIDER_MODEL_HEIGHT = 4.5; // walker_strider.glb, studs
const STRIDER_SCALE = 2.2; // the Colossal size of the hero frame
const DECK_TILE = vec(12.851, 1.525, 12.8); // dock_platform.glb, studs

function deckTiles(): Array<Vec3> {
	const out = new Array<Vec3>();
	for (let i = -4; i <= 4; i++) {
		for (let j = 0; j < 2; j++) {
			out.push(vec(i * DECK_TILE.x * 0.995, -DECK_TILE.y / 2, 15.5 - j * DECK_TILE.z * 0.995));
		}
	}
	return out;
}

/** The hero frame as a stage, in stage-local studs (add STAGE_ORIGIN for world space). */
export const PHOTO_LAYOUT: PhotoLayout = {
	camera: {
		position: vec(1.2 + math.sin(T * 0.17) * 0.9, 1.7 + math.sin(T * 0.23) * 0.25, 23.6),
		lookAt: vec(1.6, 8.6, 0),
		rollDeg: 6,
		fovDeg: 40,
	},
	avatarFeet: vec(-6.2, 0, 5.4),
	avatarYaw: 2.3,
	strider: {
		asset: "walker_strider",
		position: vec(5.0 + math.sin(T * 0.6) * 0.35, 2.95 + math.sin(T * 0.9) * 0.45, 5.6),
		rotation: vec(0.26 + math.sin(T * 0.5 + 1) * 0.04, -0.42, 0.05 + math.sin(T * 0.7) * 0.06),
		height: STRIDER_MODEL_HEIGHT * STRIDER_SCALE,
		rarity: "L",
	},
	gripUp: 2.35 / STRIDER_MODEL_HEIGHT,
	gripForward: 0.7 / STRIDER_MODEL_HEIGHT,
	background: [
		{ asset: "orbiter_lens", position: vec(-15.2, 15.2 + math.sin(T * 0.8) * 0.5, -8), rotation: vec(0, 0.5 + math.sin(T * 0.3) * 0.2, 0), height: 3 * 1.5, rarity: "U" },
		{ asset: "driftling_jelly", position: vec(16.5, 18.6 + math.sin(T * 0.7 + 2) * 0.6, -10), rotation: vec(0, -0.5, math.sin(T * 0.5) * 0.08), height: 3.5 * 1.5, rarity: "R" },
	],
	docked: [
		{ asset: "scuttler_rustback", position: vec(-19.5, 1.4, 13.2), rotation: vec(0, 0.7, 0), height: 2.5, rarity: "C" },
		{ asset: "walker_stomper", position: vec(-25.5, 1.4, 9.5), rotation: vec(0, 0.5, 0), height: 4.5, rarity: "C" },
	],
	pads: [
		{ asset: "pad_dock", position: vec(-19.5, 0, 13.2), rotation: vec(0, 0, 0), height: 1.606 * 0.9 },
		{ asset: "pad_dock", position: vec(-25.5, 0, 9.5), rotation: vec(0, 0, 0), height: 1.606 * 0.9 },
	],
	deckTiles: deckTiles(),
	deckTileSize: DECK_TILE,
	goldLight: vec(5.0, 1.6, 8.1),
	rimLight: vec(-4.2, 4.6, 5.8),
};

/** World position of a stage-local point. */
export function stageToWorld(p: Vec3, origin: Vec3 = STAGE_ORIGIN): Vec3 {
	return add(origin, p);
}

/**
 * Height of a character's root part centre above its feet. R15: HipHeight plus half the root
 * part. R6 has no HipHeight (0): its legs are 2 studs and the root sits 1 stud above them.
 */
export function rootHeightAboveFeet(isR15: boolean, hipHeight: number, rootSizeY: number): number {
	if (isR15 && hipHeight > 0) return hipHeight + rootSizeY / 2;
	return 2 + rootSizeY / 2;
}

/** How far (studs, flat) the root may drift from its mark before the server pivots it back. */
export const POSE_TOLERANCE = 0.5;

/**
 * True when a root part at `root` stands on the mark: within the tolerance of the mark's feet
 * position on the ground plane. Height is left out, because it depends on the rig.
 */
export function onMark(root: Vec3, feet: Vec3, tolerance = POSE_TOLERANCE): boolean {
	const dx = root.x - feet.x;
	const dz = root.z - feet.z;
	return dx * dx + dz * dz <= tolerance * tolerance;
}

/**
 * The avatar's facing yaw for CFrame.Angles(0, yaw, 0): the hero frame's yaw plus a half turn,
 * because the hero meshes face -Z and are turned to face +Z, while a character faces its
 * LookVector (-Z) already.
 */
export function avatarYaw(layout: PhotoLayout = PHOTO_LAYOUT): number {
	return layout.avatarYaw + math.pi;
}

// ---------- checking the frame (pure camera maths) ----------

function cross(a: Vec3, b: Vec3): Vec3 {
	return vec(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
}

function dot(a: Vec3, b: Vec3): number {
	return a.x * b.x + a.y * b.y + a.z * b.z;
}

function unit(a: Vec3): Vec3 {
	const l = length(a);
	return l > 0 ? scale(a, 1 / l) : a;
}

/** Rotates a by angle (radians) about the X, Y or Z axis. */
function rotAxis(a: Vec3, axis: "x" | "y" | "z", angle: number): Vec3 {
	const c = math.cos(angle);
	const s = math.sin(angle);
	if (axis === "x") return vec(a.x, a.y * c - a.z * s, a.y * s + a.z * c);
	if (axis === "y") return vec(a.x * c + a.z * s, a.y, -a.x * s + a.z * c);
	return vec(a.x * c - a.y * s, a.x * s + a.y * c, a.z);
}

/** Applies XYZ Euler angles (matrix Rx * Ry * Rz, like CFrame.Angles) to a vector. */
export function rotateEuler(a: Vec3, r: Vec3): Vec3 {
	return rotAxis(rotAxis(rotAxis(a, "z", r.z), "y", r.y), "x", r.x);
}

/** A point in a piece's own frame (Y up, +Z its front after the half turn), in stage space. */
export function pieceLocalToStage(piece: StagePiece, offset: Vec3): Vec3 {
	return add(piece.position, rotateEuler(offset, piece.rotation));
}

/** The beam's grip point on the Strider, stage-local. */
export function gripPoint(layout: PhotoLayout = PHOTO_LAYOUT): Vec3 {
	const h = layout.strider.height;
	return pieceLocalToStage(layout.strider, vec(0, layout.gripUp * h, layout.gripForward * h));
}

export interface FramePoint {
	readonly x: number;
	readonly y: number;
}

/**
 * Where a stage-local point lands in the frame, as fractions (0..1, origin top-left), for a
 * camera with the given aspect (width / height). Undefined behind the camera.
 */
export function projectToFrame(cam: PhotoCamera, p: Vec3, aspect: number): FramePoint | undefined {
	const back = unit(sub(cam.position, cam.lookAt)); // camera +Z (it looks down -Z)
	let right = unit(cross(vec(0, 1, 0), back));
	let up = cross(back, right);
	// roll: rotate the camera's right and up about its view axis
	const roll = math.rad(cam.rollDeg);
	const r2 = add(scale(right, math.cos(roll)), scale(up, math.sin(roll)));
	const u2 = add(scale(right, -math.sin(roll)), scale(up, math.cos(roll)));
	right = r2;
	up = u2;
	const d = sub(p, cam.position);
	const z = -dot(d, back);
	if (z <= 0) return undefined;
	const t = math.tan(math.rad(cam.fovDeg) / 2);
	const x = dot(d, right) / (z * t * aspect);
	const y = dot(d, up) / (z * t);
	return { x: 0.5 + x / 2, y: 0.5 - y / 2 };
}
