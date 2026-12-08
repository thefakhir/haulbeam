// The space suit's reference body and its pieces: which body part each piece hangs on, and how
// Lite shows it. The suit mesh (art/out/ship-beam-props/suit_kit.glb, built by
// art/src/ship-beam-props/suit.py) is modelled on this body; src/shared/suit/fit.ts moves each
// piece from its anchor's reference box to the real body part, so any body shape and scale gets a
// fitted suit. The same numbers are in art/design/suit-rig.json; tests/node/suitRig.test.ts checks
// that the two agree.
// Plain data only (no Roblox globals): the node test imports this file.

/** x, y, z in studs, Roblox axes (+Y up, front toward -Z). */
export type Vec3 = readonly [number, number, number];

export type SuitAnchor = "head" | "torso" | "waist" | "rightForearm" | "leftForearm" | "rightFoot" | "leftFoot";

export interface AnchorBox {
	/** The R15 body part this anchor is. */
	readonly part: string;
	/** Centre of the part on the reference body (feet on y = 0, facing -Z). */
	readonly centre: Vec3;
	readonly size: Vec3;
}

/** A standard R15 body at scale 1. Must match art/design/suit-rig.json "anchors". */
export const SUIT_RIG: { readonly [K in SuitAnchor]: AnchorBox } = {
	head: { part: "Head", centre: [0, 5.3, 0], size: [1.2, 1.2, 1.2] },
	torso: { part: "UpperTorso", centre: [0, 3.9, 0], size: [2, 1.6, 1] },
	waist: { part: "LowerTorso", centre: [0, 2.9, 0], size: [2, 0.4, 1] },
	rightForearm: { part: "RightLowerArm", centre: [1.5, 2.95, 0], size: [1, 1.1, 1] },
	leftForearm: { part: "LeftLowerArm", centre: [-1.5, 2.95, 0], size: [1, 1.1, 1] },
	rightFoot: { part: "RightFoot", centre: [0.5, 0.15, 0], size: [1, 0.3, 1] },
	leftFoot: { part: "LeftFoot", centre: [-0.5, 0.15, 0], size: [1, 0.3, 1] },
};

/**
 * Where each anchor sits on an R6 body, which has fewer, bigger parts: the region of the R6 part
 * that plays the R15 part, as a centre and size in fractions of that part's size. The R6 head is a
 * 2 x 1 x 1 box drawn by a mesh about 1.25 studs across, so its region is that mesh's size.
 */
export const SUIT_R6_REGIONS: {
	readonly [K in SuitAnchor]: { readonly part: string; readonly centre: Vec3; readonly size: Vec3 };
} = {
	head: { part: "Head", centre: [0, 0, 0], size: [0.625, 1.25, 1.25] },
	torso: { part: "Torso", centre: [0, 0.1, 0], size: [1, 0.8, 1] },
	waist: { part: "Torso", centre: [0, -0.4, 0], size: [1, 0.2, 1] },
	rightForearm: { part: "Right Arm", centre: [0, -0.2, 0], size: [1, 0.55, 1] },
	leftForearm: { part: "Left Arm", centre: [0, -0.2, 0], size: [1, 0.55, 1] },
	rightFoot: { part: "Right Leg", centre: [0, -0.425, 0], size: [1, 0.15, 1] },
	leftFoot: { part: "Left Leg", centre: [0, -0.425, 0], size: [1, 0.15, 1] },
};

/**
 * How Lite shows a piece (the viewer's own Lite setting; the server always builds the full suit):
 * - "keep": unchanged.
 * - "flat": glass drawn as flat dark paint (no see-through visor, no overdraw).
 * - "hide": not drawn (small details).
 */
export type SuitLitePolicy = "keep" | "flat" | "hide";

export interface SuitPiece {
	/** The mesh object's name in suit_kit.glb (and the MeshPart's name in game). */
	readonly name: string;
	readonly anchor: SuitAnchor;
	readonly lite: SuitLitePolicy;
}

/** Every piece of suit_kit.glb. Must match art/design/suit-rig.json "pieces". */
export const SUIT_PIECES: ReadonlyArray<SuitPiece> = [
	{ name: "secondary_helmet", anchor: "head", lite: "keep" },
	{ name: "glass_visor", anchor: "head", lite: "flat" },
	{ name: "trim_helmet", anchor: "head", lite: "keep" },
	{ name: "glow_helmet", anchor: "head", lite: "hide" },
	{ name: "secondary_pack", anchor: "torso", lite: "keep" },
	{ name: "trim_pack", anchor: "torso", lite: "keep" },
	{ name: "glow_pack", anchor: "torso", lite: "keep" },
	{ name: "trim_belt", anchor: "waist", lite: "hide" },
	{ name: "trim_wrist", anchor: "rightForearm", lite: "keep" },
	{ name: "glow_wrist", anchor: "rightForearm", lite: "keep" },
	{ name: "trim_cuff", anchor: "leftForearm", lite: "hide" },
	{ name: "trim_boot_r", anchor: "rightFoot", lite: "hide" },
	{ name: "trim_boot_l", anchor: "leftFoot", lite: "hide" },
];

/** The piece that carries the shoulder lamps' one light (a SpotLight shining forward). */
export const SUIT_LAMP_PIECE = "glow_pack";

/** Names the server builds and the client's Lite look reads. */
export const SUIT_MODEL_NAME = "HaulbeamSuit";
export const SUIT_LAMP_NAME = "SuitLamp";
/** Attribute on each suit part: its SuitLitePolicy. */
export const SUIT_LITE_ATTR = "SuitLite";

/**
 * The suit's body colour: hull mid (palette.json hull.mid), the hero frame's suit colour. Set on
 * the arms, legs and torso through the HumanoidDescription; the head keeps the player's own colour.
 */
export const SUIT_BODY_HEX = "#5C6680";

/** Per-player budget, checked by the smoke test: suit parts, triangles and lights. */
export const SUIT_BUDGET = { parts: 13, triangles: 2400, lights: 1 } as const;
