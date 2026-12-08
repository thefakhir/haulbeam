// The space suit on a character: one module, so anything that dresses a body (a player here, a
// later salvage-suit rig) builds the same look. It knows nothing about players or profiles.
//
// The look has two halves:
// 1. The body: a HumanoidDescription made from the character's own, with no clothes and no
//    accessories (they would poke through the helmet and pack) and the suit colour on the torso,
//    arms and legs (shared/suit/rig SUIT_BODY_HEX). The head keeps its own colour and face, which
//    shows faintly through the visor. Body parts, scales and animations are left as they are, so
//    the hand the beam emitter is welded to stays the same part.
// 2. The pieces: the MeshParts of the suit_kit template (helmet, visor, pack, shoulder lamps,
//    belt, wrist unit, cuff, boots), each fitted to its body part (shared/suit/fit) and welded on.
//    They are visual only: unanchored, Massless, CanCollide, CanQuery and CanTouch off, so the
//    character's collisions, hitbox and physics do not change. The pack piece carries one
//    SpotLight for the shoulder lamps. Server-built, so every player sees them.
// R15 and R6 bodies both work: an R6 body uses regions of its bigger parts (shared/suit/rig).
import { waitTemplate } from "shared/art/attach";
import { ArtModelKey } from "shared/generated/art";
import { anchorPartName, anchorRegion, fitPiece, RigKind } from "shared/suit/fit";
import {
	SUIT_BODY_HEX,
	SUIT_LAMP_NAME,
	SUIT_LAMP_PIECE,
	SUIT_LITE_ATTR,
	SUIT_MODEL_NAME,
	SUIT_PIECES,
	SUIT_RIG,
	Vec3,
} from "shared/suit/rig";

/** The art key of the suit mesh (content/art.json5). */
export const SUIT_ART_KEY: ArtModelKey = "suit_kit";

const LAMP_COLOR = Color3.fromHex("#E8FEFF");

function vec(v: Vector3): Vec3 {
	return [v.X, v.Y, v.Z];
}

function rigOf(character: Model): RigKind | undefined {
	const humanoid = character.FindFirstChildOfClass("Humanoid");
	if (humanoid === undefined) return undefined;
	return humanoid.RigType === Enum.HumanoidRigType.R15 ? "R15" : "R6";
}

/**
 * The suit mesh template, or undefined when it has no mesh (not uploaded, failed or still
 * loading): then the suit is the body half only. Yields until the art is ready (about a minute
 * at most).
 */
export function suitTemplate(): Model | undefined {
	const t = waitTemplate(SUIT_ART_KEY);
	if (t === undefined || t.GetAttribute("Fallback") === true) return undefined;
	return t;
}

/** The suited body: the character's own description with no clothes or accessories, suit colours. */
export function suitedDescription(own: HumanoidDescription): HumanoidDescription {
	const d = own.Clone();
	d.Shirt = 0;
	d.Pants = 0;
	d.GraphicTShirt = 0;
	d.SetAccessories([], true);
	d.HatAccessory = "";
	d.HairAccessory = "";
	d.FaceAccessory = "";
	d.NeckAccessory = "";
	d.ShouldersAccessory = "";
	d.FrontAccessory = "";
	d.BackAccessory = "";
	d.WaistAccessory = "";
	const c = Color3.fromHex(SUIT_BODY_HEX);
	d.TorsoColor = c;
	d.LeftArmColor = c;
	d.RightArmColor = c;
	d.LeftLegColor = c;
	d.RightLegColor = c;
	// Newer descriptions also hold one BodyPartDescription per body part, with its own colour.
	for (const child of d.GetChildren()) {
		if (child.IsA("BodyPartDescription") && child.BodyPart !== Enum.BodyPart.Head) child.Color = c;
		else if (child.IsA("AccessoryDescription")) child.Destroy();
	}
	return d;
}

/** True when the character wears the suit pieces. */
export function hasSuitPieces(character: Model): boolean {
	return character.FindFirstChild(SUIT_MODEL_NAME) !== undefined;
}

/** Takes the suit pieces off (the body look is not changed). Safe to call when there are none. */
export function removeSuitPieces(character: Model): void {
	for (const child of character.GetChildren()) if (child.Name === SUIT_MODEL_NAME) child.Destroy();
}

/**
 * Fits and welds the suit pieces onto a character (R15 or R6). Pieces whose body part is missing
 * are left out. Returns the number of pieces built. Does not yield.
 */
export function buildSuitPieces(character: Model, template: Model): number {
	removeSuitPieces(character);
	const rig = rigOf(character);
	if (rig === undefined) return 0;
	const head = character.FindFirstChild("Head");
	// A head drawn by a SpecialMesh (every R6 head, and classic heads on R15) is a box bigger than
	// the head you see; its region is the mesh's size, as on R6.
	const headRig: RigKind = head !== undefined && head.FindFirstChildOfClass("SpecialMesh") !== undefined ? "R6" : rig;
	const model = new Instance("Model");
	model.Name = SUIT_MODEL_NAME;
	let built = 0;
	for (const piece of SUIT_PIECES) {
		const src = template.FindFirstChild(piece.name);
		if (src === undefined || !src.IsA("BasePart")) continue;
		const pieceRig = piece.anchor === "head" ? headRig : rig;
		const anchor = character.FindFirstChild(anchorPartName(piece.anchor, rig));
		if (anchor === undefined || !anchor.IsA("BasePart")) continue;
		const region = anchorRegion(piece.anchor, pieceRig, vec(anchor.Size));
		const fit = fitPiece(SUIT_RIG[piece.anchor], region, vec(src.Position), vec(src.Size));
		const part = src.Clone();
		part.Anchored = false;
		part.CanCollide = false;
		part.CanQuery = false;
		part.CanTouch = false;
		part.Massless = true;
		part.CastShadow = false;
		part.Size = new Vector3(fit.size[0], fit.size[1], fit.size[2]);
		// Keep the template part's own turn (AssetLoader turns imported meshes to face -Z).
		const c0 = new CFrame(fit.offset[0], fit.offset[1], fit.offset[2]).mul(src.CFrame.Rotation);
		part.CFrame = anchor.CFrame.mul(c0);
		part.SetAttribute(SUIT_LITE_ATTR, piece.lite);
		const weld = new Instance("Weld");
		weld.Part0 = anchor;
		weld.Part1 = part;
		weld.C0 = c0;
		weld.Parent = part;
		if (piece.name === SUIT_LAMP_PIECE) {
			const lamp = new Instance("SpotLight");
			lamp.Name = SUIT_LAMP_NAME;
			lamp.Face = Enum.NormalId.Front;
			lamp.Angle = 70;
			lamp.Range = 16;
			lamp.Brightness = 1.2;
			lamp.Color = LAMP_COLOR;
			lamp.Shadows = false;
			lamp.Parent = part;
		}
		part.Parent = model;
		built += 1;
	}
	model.Parent = character;
	return built;
}

function humanoidOf(character: Model): Humanoid {
	const humanoid = character.FindFirstChildOfClass("Humanoid");
	if (humanoid === undefined) error("the character has no Humanoid");
	return humanoid;
}

/**
 * Puts the whole suit on: the suited body made from `own` (the character's own description, from
 * ownDescription before the first wear), then the pieces when the template has a mesh. Returns
 * the number of pieces. Yields; throws if the body look cannot be applied.
 */
export function wearSuit(character: Model, own: HumanoidDescription, template: Model | undefined): number {
	const humanoid = humanoidOf(character);
	humanoid.ApplyDescriptionAsync(suitedDescription(own));
	if (character.Parent === undefined) return 0;
	return template !== undefined ? buildSuitPieces(character, template) : 0;
}

/** Takes the suit off: the pieces, then the character's own body look back. Yields. */
export function takeOffSuit(character: Model, own: HumanoidDescription): void {
	removeSuitPieces(character);
	const humanoid = character.FindFirstChildOfClass("Humanoid");
	if (humanoid !== undefined && character.Parent !== undefined) humanoid.ApplyDescriptionAsync(own);
}

/** The character's own description, as it is now (call before the first wearSuit). */
export function ownDescription(character: Model): HumanoidDescription {
	return humanoidOf(character).GetAppliedDescription();
}
