// Placing art: the facing fix, scaling a mesh to a hitbox and picking a wreck's look.
// Pure: no Roblox services, so Lune specs run it.
import { hash32 } from "@haulbeam/rng";

/**
 * The Roblox importer turns a .glb 180 degrees about Y: our .glb files face -Z, and the loaded
 * model faces +Z (measured on TEST, art/design/roblox-constraints.md). AssetLoader turns each
 * template by this much so templates face -Z, like a CFrame's LookVector.
 */
export const IMPORT_FACING_FIX_DEGREES = 180;

export interface Box {
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

/**
 * Uniform scale that fits a model's bounds inside a box (the gameplay hitbox), so the mesh never
 * pokes far outside what the server checks. `slack` lets it overhang a little (1.25 = 25%).
 * Returns 1 for a degenerate model.
 */
export function fitScale(boundsMin: Box, boundsMax: Box, box: Box, slack = 1): number {
	const sx = boundsMax.x - boundsMin.x;
	const sy = boundsMax.y - boundsMin.y;
	const sz = boundsMax.z - boundsMin.z;
	if (sx <= 0 || sy <= 0 || sz <= 0) return 1;
	return math.min((box.x * slack) / sx, (box.y * slack) / sy, (box.z * slack) / sz);
}

/** The model's centre in its own axes; the loader offsets the mesh by -centre to centre it on a hitbox. */
export function boundsCentre(boundsMin: Box, boundsMax: Box): Box {
	return {
		x: (boundsMin.x + boundsMax.x) / 2,
		y: (boundsMin.y + boundsMax.y) / 2,
		z: (boundsMin.z + boundsMax.z) / 2,
	};
}

/**
 * A wreck's look, the same on the server and every client: a hash of the wreck id picks one of
 * the looks. Undefined when there are none.
 */
export function pickLook<T>(wreckId: string, looks: ReadonlyArray<T>): T | undefined {
	const n = looks.size();
	if (n === 0) return undefined;
	return looks[hash32(wreckId) % n];
}
