// The Daily Derelict's lit accents, drawn by the runner's client (DailyLocalWorld): a thin glowing
// strip along the top of every wall block, so the maze reads at a glance from the camera above,
// and one light over the current room. Both are skipped in Lite. Pure: no Roblox services.

/**
 * The strip on a wall top: a deep cyan (the hull accent, bible 2.5), thin and part see-through, so
 * it reads as a line under bloom rather than a white glare (a pale #8FEFF7 at 0.6 studs and 0.15
 * transparency bloomed to white in the play test).
 */
export const WALL_STRIP = {
	colorHex: "#2FA9B8",
	/** Strip width across the wall, in studs (walls are 4 studs a cell). */
	width: 0.4,
	thickness: 0.2,
	transparency: 0.35,
} as const;

/** The light over the current room: cool white, no shadows, hung above the wall tops. */
export const ROOM_LIGHT = {
	colorHex: "#E4ECFF",
	brightness: 1.6,
	range: 40,
	/** Studs above the wall tops. */
	lift: 6,
} as const;

/**
 * The strip's footprint on a wall block of w x h cells: along the block's long side (the whole
 * length less a small margin), WALL_STRIP.width across. A single-cell pillar gets a small square.
 */
export function wallStrip(w: number, h: number): { sizeX: number; sizeZ: number } {
	const margin = 0.4;
	if (w >= h) return { sizeX: math.max(WALL_STRIP.width, w * 4 - margin), sizeZ: WALL_STRIP.width };
	return { sizeX: WALL_STRIP.width, sizeZ: math.max(WALL_STRIP.width, h * 4 - margin) };
}

/**
 * Where the room light hangs: over the middle of the room's cells (x0..x0+w-1, y0..y0+h-1, mapped
 * to the world by `cell`), ROOM_LIGHT.lift studs above the wall tops.
 */
export function roomLightAt(
	x0: number,
	y0: number,
	w: number,
	h: number,
	cell: (x: number, y: number) => { x: number; y: number; z: number },
	wallHeight: number,
): { x: number; y: number; z: number } {
	const a = cell(x0, y0);
	const b = cell(x0 + w - 1, y0 + h - 1);
	return { x: (a.x + b.x) / 2, y: a.y + wallHeight + ROOM_LIGHT.lift, z: (a.z + b.z) / 2 };
}
