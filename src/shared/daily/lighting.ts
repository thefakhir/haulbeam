// The Daily Derelict's lit accents, drawn by the runner's client (DailyLocalWorld): a thin glowing
// strip along the top of every wall block, so the maze reads at a glance from the camera above,
// and one light over the current room (both skipped in Lite). Every room has its own accent
// colour (ROOM_ACCENTS): its wall strips glow in it, its wall tops are tinted toward it and a
// painted band runs round its walls just under the top, so the hull is not one blue and each room
// reads apart at small size. Pure: no Roblox services.
import type { CellRect } from "./layout";

/**
 * The strip on a wall top: thin and part see-through, so it reads as a line under bloom rather
 * than a white glare (a pale #8FEFF7 at 0.6 studs and 0.15 transparency bloomed to white in the
 * play test). Its colour is the room's accent glow; colorHex is the deep cyan of the hull accent
 * (bible 2.5), one of the accents.
 */
export const WALL_STRIP = {
	colorHex: "#2FA9B8",
	/** Strip width across the wall, in studs (walls are 4 studs a cell). */
	width: 0.4,
	thickness: 0.2,
	transparency: 0.35,
} as const;

/**
 * The light over the current room: cool white, no shadows, hung above the wall tops. Soft and
 * high: at brightness 1.6, 6 studs up, it left white hot spots on the wall tops and tipped the
 * crate's top and the runner's helmet over into pure white; the interior ambient does the lifting.
 */
export const ROOM_LIGHT = {
	colorHex: "#E4ECFF",
	brightness: 0.3,
	range: 40,
	/** Studs above the wall tops. */
	lift: 14,
} as const;

/**
 * Derelict colours that must keep their hue under the interior lift, and the hull paint:
 * - checkpoint: the Neon checkpoint pad, a steel blue (the pale hull key #9FB4C8 as Neon rendered
 *   as a white blob under the runner's feet);
 * - crate: the paint on the crate's body, the cargo tan of the primitive crate (the art crate's
 *   near-white body clipped to white on its lit top).
 */
export const DERELICT_PAINT = {
	checkpointHex: "#4A8FB0",
	// The hull: dark slate walls on a light steel floor, so the walkable cells stand out by value
	// (the server's course parts, DailyArt).
	wallHex: "#3A4152",
	floorHex: "#868A90",
	// Cargo tan (the primitive crate's #C9A36B) at the paint ceiling.
	crateHex: "#B7945E",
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

/**
 * One room's accent: `glowHex` for the Neon wall strips (deep, so bloom keeps the hue; saturated,
 * so the pale-glow cap leaves it as it is) and `paintHex` for the painted band and the wall-top
 * tint (under the paint ceiling). From the bible's warm counterweights and guests: hazard amber,
 * Core Shard magenta, the hull's rim orange, and the hull accent cyan. Neighbours in the cycle
 * differ by ΔE76 well over 20; amber and rust (the closest pair) are never next to each other.
 */
export interface RoomAccent {
	readonly name: string;
	readonly glowHex: string;
	readonly paintHex: string;
}

export const ROOM_ACCENTS: ReadonlyArray<RoomAccent> = [
	{ name: "amber", glowHex: "#C8841C", paintHex: "#B7801E" },
	{ name: "magenta", glowHex: "#B8369A", paintHex: "#AD3A92" },
	{ name: "rust", glowHex: "#C4562C", paintHex: "#B5532E" },
	{ name: "cyan", glowHex: WALL_STRIP.colorHex, paintHex: "#2A8E9C" },
];

/** The accent of room (chunk) `room`: the rooms cycle through ROOM_ACCENTS, the first one amber. */
export function accentForRoom(room: number): RoomAccent {
	const n = ROOM_ACCENTS.size();
	const i = ((math.floor(room) % n) + n) % n;
	return ROOM_ACCENTS[i];
}

/**
 * The band painted round a room's walls just under their top (studs), and how far the wall-top
 * tint moves from the wall paint toward the accent paint.
 */
export const WALL_BAND = {
	height: 1.2,
	/** Studs from the wall top down to the band's top edge. */
	fromTop: 0.8,
	/** The band stands this far out from each wall face, so it never z-fights. */
	inset: 0.08,
	capThickness: 0.1,
	capTint: 0.4,
} as const;

/** The room light leans this far from cool white toward the room's accent glow. */
export const ROOM_LIGHT_TINT = 0.3;

/** A wall block cut to the rows of one room. */
export interface RoomWallRun extends CellRect {
	readonly room: number;
}

/**
 * Cuts the course's wall blocks at room boundaries, so each piece takes one room's accent. A row
 * belongs to the last room (chunk) starting at or before it; rows before the first room go to it.
 * Rooms are stacked north along y and never share a row.
 */
export function wallRunsByRoom(
	walls: ReadonlyArray<CellRect>,
	rooms: ReadonlyArray<{ readonly y0: number; readonly h: number }>,
): Array<RoomWallRun> {
	const roomOfRow = (y: number) => {
		let found = 0;
		rooms.forEach((r, k) => {
			if (r.y0 <= y) found = k;
		});
		return found;
	};
	const out = new Array<RoomWallRun>();
	for (const r of walls) {
		let start = r.y;
		let room = roomOfRow(r.y);
		for (let y = r.y + 1; y <= r.y + r.h; y++) {
			const rowRoom = y < r.y + r.h ? roomOfRow(y) : -1;
			if (rowRoom === room) continue;
			out.push({ x: r.x, y: start, w: r.w, h: y - start, room });
			start = y;
			room = rowRoom;
		}
	}
	return out;
}

/** A colour part way from `a` to `b` (0..1), as #RRGGBB. */
export function mixHex(a: string, b: string, t: number): string {
	const ch = (hex: string, i: number) => tonumber(hex.sub(i, i + 1), 16) ?? 0;
	const k = math.clamp(t, 0, 1);
	let out = "#";
	for (const i of [2, 4, 6]) {
		const v = math.floor(ch(a, i) + (ch(b, i) - ch(a, i)) * k + 0.5);
		out += string.format("%02X", math.clamp(v, 0, 255));
	}
	return out;
}
