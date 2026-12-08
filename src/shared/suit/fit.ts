// Fits a suit piece to a real body: the pure maths, no Roblox services, so Lune specs run it.
//
// A piece is modelled on the reference body (shared/suit/rig.ts). Its box (centre and size in the
// reference body's axes) is re-expressed relative to its anchor's reference box, scaled on each
// axis by how much bigger or smaller the real body part is, and placed relative to the real part.
// The result is an offset in the body part's own axes (for a Weld's C0) and a size.
import { AnchorBox, SUIT_R6_REGIONS, SUIT_RIG, SuitAnchor, Vec3 } from "./rig";

export type RigKind = "R15" | "R6";

/** The box on a real body part that plays an anchor: centre in the part's own axes, and size. */
export interface PartRegion {
	readonly centre: Vec3;
	readonly size: Vec3;
}

export interface PieceFit {
	/** Centre of the piece in the body part's own axes. */
	readonly offset: Vec3;
	readonly size: Vec3;
}

/** Smallest piece size along any axis, so a tiny or broken body part never gives a zero size. */
export const MIN_PIECE_SIZE = 0.05;

/** The body part an anchor hangs on, for this rig. */
export function anchorPartName(anchor: SuitAnchor, rig: RigKind): string {
	return rig === "R15" ? SUIT_RIG[anchor].part : SUIT_R6_REGIONS[anchor].part;
}

/** The region of a body part (of this size) that plays the anchor. R15 parts are used whole. */
export function anchorRegion(anchor: SuitAnchor, rig: RigKind, partSize: Vec3): PartRegion {
	if (rig === "R15") return { centre: [0, 0, 0], size: partSize };
	const r = SUIT_R6_REGIONS[anchor];
	return {
		centre: [r.centre[0] * partSize[0], r.centre[1] * partSize[1], r.centre[2] * partSize[2]],
		size: [r.size[0] * partSize[0], r.size[1] * partSize[1], r.size[2] * partSize[2]],
	};
}

function ratio(actual: number, reference: number): number {
	return reference > 0 && actual > 0 ? actual / reference : 1;
}

/**
 * Fits one piece. `pieceCentre` and `pieceSize` are the piece's box on the reference body,
 * `ref` its anchor's reference box and `region` the real body part's region.
 */
export function fitPiece(ref: AnchorBox, region: PartRegion, pieceCentre: Vec3, pieceSize: Vec3): PieceFit {
	const s: Vec3 = [
		ratio(region.size[0], ref.size[0]),
		ratio(region.size[1], ref.size[1]),
		ratio(region.size[2], ref.size[2]),
	];
	return {
		offset: [
			region.centre[0] + (pieceCentre[0] - ref.centre[0]) * s[0],
			region.centre[1] + (pieceCentre[1] - ref.centre[1]) * s[1],
			region.centre[2] + (pieceCentre[2] - ref.centre[2]) * s[2],
		],
		size: [
			math.max(pieceSize[0] * s[0], MIN_PIECE_SIZE),
			math.max(pieceSize[1] * s[1], MIN_PIECE_SIZE),
			math.max(pieceSize[2] * s[2], MIN_PIECE_SIZE),
		],
	};
}
