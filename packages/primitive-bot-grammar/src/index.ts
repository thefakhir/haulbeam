// @haulbeam/primitive-bot-grammar: a bot data row in, at most 12 primitive part specs out.
// Pure: no Roblox services, no task library, no Instance APIs. See README.md for the rules.

/** The five material slots of the art bible (3.1). */
export type Slot = "primary" | "secondary" | "trim" | "glow" | "glass";

/** Primitive shapes the server can build from plain Parts (no CSG). */
export type Shape = "block" | "ball" | "cylinder" | "wedge";

export interface Vec3Like {
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

/** One part of a bot at size 1.0. Offsets are from the base centre; +Y is up, the bot faces -Z. */
export interface PartSpec {
	readonly name: string;
	readonly slot: Slot;
	readonly shape: Shape;
	readonly size: Vec3Like;
	readonly offset: Vec3Like;
	/** Rotation in degrees about X, then Y, then Z. */
	readonly rotationDeg: Vec3Like;
	/** #RRGGBB. */
	readonly colorHex: string;
	/** Reboot reveal order: lower snaps in first. Eyes come last. */
	readonly revealOrder: number;
}

/** The fields of a bot data row the grammar reads. */
export interface BotRow {
	readonly family: string;
	readonly heightStuds: number;
	/** The counted feature for Scuttlers (bible 4.1). Even, so legs come in pairs. */
	readonly legs: number;
	readonly primaryHex: string;
	readonly secondaryHex: string;
	readonly trimHex: string;
}

/** Most parts one bot may use (PLAN 1.10). */
export const MAX_BOT_PARTS = 12;

/** Parts every bot gets besides its legs: body, shell, frame, two eye plates, two eyes, antenna. */
export const FIXED_BOT_PARTS = 8;

/** Eye colour of a drifting wreck before it reboots (bible 4.2). */
export const DIM_EYE_HEX = "#343A4E";

function v(x: number, y: number, z: number): Vec3Like {
	return { x, y, z };
}

const NO_ROTATION = v(0, 0, 0);

/**
 * The Scuttler body plan (bible 4.1): a low wedge body wider than tall, a secondary shell on top,
 * a dark frame underneath, splayed legs in pairs, two round eyes on dark plates on the front
 * slope and one asymmetric antenna. Every size scales with the row's height (2.5 studs is 1.0).
 *
 * @param eyeHex the eye colour: the rarity colour for a docked bot, DIM_EYE_HEX for a wreck.
 */
export function buildBotSpec(row: BotRow, eyeHex: string): Array<PartSpec> {
	if (row.legs < 0 || row.legs % 2 !== 0) error(`legs must be an even number, got ${row.legs}`);
	const count = FIXED_BOT_PARTS + row.legs;
	if (count > MAX_BOT_PARTS) error(`a bot with ${row.legs} legs needs ${count} parts, above ${MAX_BOT_PARTS}`);

	const k = row.heightStuds / 2.5;
	const parts = new Array<PartSpec>();
	const legHeight = 0.9 * k;
	const bodyY = 0.5 * k + 0.6 * k;

	parts.push({
		name: "Frame",
		slot: "trim",
		shape: "block",
		size: v(2.6 * k, 0.25 * k, 3 * k),
		offset: v(0, 0.55 * k, 0),
		rotationDeg: NO_ROTATION,
		colorHex: row.trimHex,
		revealOrder: 0,
	});
	parts.push({
		name: "Body",
		slot: "primary",
		shape: "block",
		size: v(2.4 * k, 1.2 * k, 2.8 * k),
		offset: v(0, bodyY, 0.1 * k),
		rotationDeg: NO_ROTATION,
		colorHex: row.primaryHex,
		revealOrder: 1,
	});
	// The shell: a wedge on the back of the body. A Roblox WedgePart's slope faces -Z (assumed from
	// the engine's default orientation; checked by eye in TEST), so it slopes down to the front.
	parts.push({
		name: "Shell",
		slot: "secondary",
		shape: "wedge",
		size: v(1.9 * k, 0.6 * k, 1.6 * k),
		offset: v(0, bodyY + 0.9 * k, 0.4 * k),
		rotationDeg: NO_ROTATION,
		colorHex: row.secondaryHex,
		revealOrder: 2,
	});

	const legPairs = row.legs / 2;
	for (let i = 0; i < legPairs; i++) {
		// Spread the pairs evenly from front to back.
		const t = legPairs === 1 ? 0.5 : i / (legPairs - 1);
		const z = (-1 + 2 * t) * 1.05 * k;
		for (const side of [-1, 1]) {
			parts.push({
				name: `Leg${i * 2 + (side < 0 ? 1 : 2)}`,
				slot: "secondary",
				shape: "block",
				size: v(0.45 * k, legHeight, 0.45 * k),
				offset: v(side * 1.35 * k, legHeight / 2, z),
				// Splayed outward by 20 degrees (bible 4.1: legs splayed).
				rotationDeg: v(0, 0, side * -20),
				colorHex: row.secondaryHex,
				revealOrder: 3,
			});
		}
	}

	const eyeY = bodyY + 0.25 * k;
	const frontZ = -1.3 * k;
	for (const side of [-1, 1]) {
		parts.push({
			name: side < 0 ? "EyePlateL" : "EyePlateR",
			slot: "trim",
			shape: "block",
			size: v(0.6 * k, 0.55 * k, 0.12 * k),
			offset: v(side * 0.55 * k, eyeY, frontZ - 0.06 * k),
			rotationDeg: NO_ROTATION,
			colorHex: row.trimHex,
			revealOrder: 4,
		});
	}
	parts.push({
		name: "Antenna",
		slot: "trim",
		shape: "cylinder",
		size: v(0.9 * k, 0.12 * k, 0.12 * k),
		offset: v(0.7 * k, bodyY + 1.0 * k, 0.8 * k),
		// A cylinder's axis is X; stand it up and tilt it back a little (the one asymmetric detail).
		rotationDeg: v(0, 0, 75),
		colorHex: row.trimHex,
		revealOrder: 4,
	});
	for (const side of [-1, 1]) {
		parts.push({
			name: side < 0 ? "EyeL" : "EyeR",
			slot: "glow",
			shape: "ball",
			size: v(0.36 * k, 0.36 * k, 0.36 * k),
			offset: v(side * 0.55 * k, eyeY, frontZ - 0.16 * k),
			rotationDeg: NO_ROTATION,
			colorHex: eyeHex,
			revealOrder: 5,
		});
	}
	return parts;
}

/**
 * The fallback for the pickup_scrap_cluster prop (bible 4.4): three small scrap chunks in hull
 * metals with one glowing bit, about 1.5 studs across. Used for the Scrap pop and the offline
 * claim screen until the mesh id lands.
 */
export function buildScrapClusterSpec(): Array<PartSpec> {
	return [
		{
			name: "ChunkA",
			slot: "primary",
			shape: "block",
			size: v(0.8, 0.5, 0.6),
			offset: v(-0.25, 0.25, 0),
			rotationDeg: v(0, 20, 8),
			colorHex: "#8C97AF",
			revealOrder: 0,
		},
		{
			name: "ChunkB",
			slot: "trim",
			shape: "block",
			size: v(0.6, 0.4, 0.7),
			offset: v(0.35, 0.2, 0.15),
			rotationDeg: v(0, -30, 0),
			colorHex: "#5C6680",
			revealOrder: 0,
		},
		{
			name: "Bolt",
			slot: "glow",
			shape: "ball",
			size: v(0.35, 0.35, 0.35),
			offset: v(0.05, 0.6, -0.1),
			rotationDeg: NO_ROTATION,
			colorHex: "#7DFF6A",
			revealOrder: 1,
		},
	];
}

/** Rotation that stands a cylinder (axis X) upright (axis Y). */
const UPRIGHT = v(0, 0, 90);
/** Rotation that turns a cylinder's axis toward the front (-Z), so it shows as a disc. */
const FACING = v(0, 90, 0);

/**
 * The fallback for the capacitor_rig set piece (bible 4.3): two tall coils around a floating
 * ring, on a dark base. The ring's Glow part ("Ring") pulses on the charge rhythm. About 8 studs
 * wide and 7 tall; 8 parts.
 */
export function buildCapacitorRigSpec(): Array<PartSpec> {
	const coil = (name: string, x: number): PartSpec => ({
		name,
		slot: "primary",
		shape: "cylinder",
		size: v(6, 1.4, 1.4),
		offset: v(x, 3.5, 0),
		rotationDeg: UPRIGHT,
		colorHex: "#8C97AF",
		revealOrder: 1,
	});
	const cap = (name: string, x: number): PartSpec => ({
		name,
		slot: "secondary",
		shape: "ball",
		size: v(1.8, 1.8, 1.8),
		offset: v(x, 6.6, 0),
		rotationDeg: NO_ROTATION,
		colorHex: "#E6E2D6",
		revealOrder: 2,
	});
	return [
		{
			name: "Base",
			slot: "trim",
			shape: "block",
			size: v(8, 0.5, 3),
			offset: v(0, 0.25, 0),
			rotationDeg: NO_ROTATION,
			colorHex: "#343A4E",
			revealOrder: 0,
		},
		coil("CoilLeft", -3),
		coil("CoilRight", 3),
		cap("CapLeft", -3),
		cap("CapRight", 3),
		{
			name: "Ring",
			slot: "glow",
			shape: "cylinder",
			size: v(0.3, 3.6, 3.6),
			offset: v(0, 3.8, 0),
			rotationDeg: FACING,
			colorHex: "#3FF0FF",
			revealOrder: 3,
		},
		{
			name: "Membrane",
			slot: "glass",
			shape: "cylinder",
			size: v(0.4, 2.8, 2.8),
			offset: v(0, 3.8, 0),
			rotationDeg: FACING,
			colorHex: "#1B1E2B",
			revealOrder: 3,
		},
		{
			name: "Bus",
			slot: "trim",
			shape: "block",
			size: v(6, 0.4, 0.4),
			offset: v(0, 1.2, 0),
			rotationDeg: NO_ROTATION,
			colorHex: "#5C6680",
			revealOrder: 1,
		},
	];
}

/**
 * The fallback for the pickup_power_cell prop: a 1.5-stud Beam Power cell (a barrel in hull
 * metal with a cyan charge band and dark caps). Used for the Beam Power gain pop.
 */
export function buildPowerCellSpec(): Array<PartSpec> {
	return [
		{
			name: "Barrel",
			slot: "primary",
			shape: "cylinder",
			size: v(1.2, 0.9, 0.9),
			offset: v(0, 0.75, 0),
			rotationDeg: UPRIGHT,
			colorHex: "#8C97AF",
			revealOrder: 0,
		},
		{
			name: "Band",
			slot: "glow",
			shape: "cylinder",
			size: v(0.3, 0.98, 0.98),
			offset: v(0, 0.75, 0),
			rotationDeg: UPRIGHT,
			colorHex: "#3FF0FF",
			revealOrder: 1,
		},
		{
			name: "CapTop",
			slot: "trim",
			shape: "cylinder",
			size: v(0.15, 0.6, 0.6),
			offset: v(0, 1.42, 0),
			rotationDeg: UPRIGHT,
			colorHex: "#343A4E",
			revealOrder: 0,
		},
		{
			name: "CapBottom",
			slot: "trim",
			shape: "cylinder",
			size: v(0.15, 0.95, 0.95),
			offset: v(0, 0.08, 0),
			rotationDeg: UPRIGHT,
			colorHex: "#343A4E",
			revealOrder: 0,
		},
	];
}

/** The parts of a spec in one slot, for checks and Lite mode. */
export function partsInSlot(spec: ReadonlyArray<PartSpec>, slot: Slot): Array<PartSpec> {
	const out = new Array<PartSpec>();
	for (const p of spec) if (p.slot === slot) out.push(p);
	return out;
}

/** Height of the spec's bounding box above the base, in studs. */
export function specHeight(spec: ReadonlyArray<PartSpec>): number {
	let top = 0;
	for (const p of spec) {
		// Rotated parts are bounded loosely by their largest side.
		const half = p.rotationDeg.x === 0 && p.rotationDeg.z === 0 ? p.size.y / 2 : math.max(p.size.x, p.size.y, p.size.z) / 2;
		top = math.max(top, p.offset.y + half);
	}
	return top;
}
