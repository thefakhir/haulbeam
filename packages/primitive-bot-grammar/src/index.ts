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
	/**
	 * Picks the body plan: "walkers", "orbiters", "haulers" and "driftlings" have their own;
	 * every other family gets the Scuttler plan.
	 */
	readonly family: string;
	readonly heightStuds: number;
	/** The mesh's real leg count (bible 4.1). Even, so legs come in pairs; the fallback builds at most MAX_FALLBACK_LEGS. */
	readonly legs: number;
	readonly primaryHex: string;
	readonly secondaryHex: string;
	readonly trimHex: string;
}

/** Most parts one bot may use, its rarity look included (the 12-object budget). */
export const MAX_BOT_PARTS = 12;

/** Parts every Scuttler gets besides its legs: frame, body, shell, eye plate, antenna, two eyes. */
export const FIXED_BOT_PARTS = 7;

/**
 * Most legs the fallback builds. A mesh may have more (scuttler_spindle has 8); the fallback
 * keeps 4, so a bot with its Epic shell (one copy of the body) still fits in MAX_BOT_PARTS.
 */
export const MAX_FALLBACK_LEGS = 4;

/** Parts of the Walker plan: hips, torso, pack, two legs, two feet, visor plate, visor, antenna. */
export const WALKER_PARTS = 10;

/** Parts of the Orbiter plan: core, ring, lens plate, lens, fin, thruster. */
export const ORBITER_PARTS = 6;

/** Parts of the Hauler plan: two treads, chassis, body, cab, roof, tool arm, tool, cab plate, cab light. */
export const HAULER_PARTS = 10;

/** Parts of the Driftling plan: dome, rim, belly, crown, two eyes, four tentacles. */
export const DRIFTLING_PARTS = 10;

/** Legs the fallback builds for a row: the real count, capped and kept even. */
export function fallbackLegs(row: BotRow): number {
	const legs = math.min(row.legs, MAX_FALLBACK_LEGS);
	return legs - (legs % 2);
}

/** Eye colour of a drifting wreck before it reboots (bible 4.2). */
export const DIM_EYE_HEX = "#343A4E";

function v(x: number, y: number, z: number): Vec3Like {
	return { x, y, z };
}

const NO_ROTATION = v(0, 0, 0);

/**
 * The fallback bot for a data row, at most MAX_BOT_PARTS - 1 parts so a one-part rarity shell
 * still fits. Walkers get the Walker plan, every other family the Scuttler plan.
 *
 * @param eyeHex the eye colour: the rarity glow for a docked bot, DIM_EYE_HEX for a wreck.
 */
export function buildBotSpec(row: BotRow, eyeHex: string): Array<PartSpec> {
	if (row.legs < 0 || row.legs % 2 !== 0) error(`legs must be an even number, got ${row.legs}`);
	if (row.family === "walkers") return buildWalkerSpec(row, eyeHex);
	if (row.family === "orbiters") return buildOrbiterSpec(row, eyeHex);
	if (row.family === "haulers") return buildHaulerSpec(row, eyeHex);
	if (row.family === "driftlings") return buildDriftlingSpec(row, eyeHex);
	return buildScuttlerSpec(row, eyeHex);
}

/** One part, with the reveal order and colour given. */
function part(
	name: string,
	slot: Slot,
	shape: Shape,
	size: Vec3Like,
	offset: Vec3Like,
	colorHex: string,
	revealOrder: number,
	rotationDeg: Vec3Like = NO_ROTATION,
): PartSpec {
	return { name, slot, shape, size, offset, rotationDeg, colorHex, revealOrder };
}

/**
 * The Orbiter body plan (bible 4.1): a sphere floating over a stub thruster, one flat ring (a thin
 * disc, since plain Parts cannot make a hoop) tilted a little, a round lens on a dark plate on the
 * front and a small fin on top. 3.0 studs is 1.0.
 */
function buildOrbiterSpec(row: BotRow, eyeHex: string): Array<PartSpec> {
	const k = row.heightStuds / 3;
	const coreY = 1.55 * k;
	const r = 0.95 * k;
	return [
		part("Thruster", "trim", "cylinder", v(0.5 * k, 0.6 * k, 0.6 * k), v(0, 0.35 * k, 0), row.trimHex, 0, v(0, 0, 90)),
		part("Core", "primary", "ball", v(2 * r, 2 * r, 2 * r), v(0, coreY, 0), row.primaryHex, 1),
		// A cylinder's axis is X; turned to stand on Y it is a flat disc, then tilted 10 degrees.
		part("Ring", "secondary", "cylinder", v(0.16 * k, 3 * k, 3 * k), v(0, coreY, 0), row.secondaryHex, 2, v(10, 0, 90)),
		part("Fin", "trim", "block", v(0.25 * k, 0.6 * k, 0.7 * k), v(0, coreY + r + 0.15 * k, 0.15 * k), row.trimHex, 3),
		part("LensPlate", "trim", "cylinder", v(0.16 * k, 1.0 * k, 1.0 * k), v(0, coreY + 0.1 * k, -r + 0.02 * k), row.trimHex, 4, v(0, 90, 0)),
		part("Lens", "glow", "ball", v(0.6 * k, 0.6 * k, 0.6 * k), v(0, coreY + 0.1 * k, -r - 0.08 * k), eyeHex, 5),
	];
}

/**
 * The Hauler body plan (bible 4.1): a low body on two treads, a cab at the back with a lit window,
 * and a front tool (a blade on an arm in the fallback). 3.0 studs is 1.0.
 */
function buildHaulerSpec(row: BotRow, eyeHex: string): Array<PartSpec> {
	const k = row.heightStuds / 3;
	const parts = new Array<PartSpec>();
	for (const side of [-1, 1]) {
		parts.push(
			part(side < 0 ? "TreadL" : "TreadR", "trim", "block", v(0.6 * k, 0.8 * k, 3.2 * k), v(side * 0.95 * k, 0.4 * k, 0), row.trimHex, 0),
		);
	}
	parts.push(part("Chassis", "trim", "block", v(1.4 * k, 0.3 * k, 2.8 * k), v(0, 0.75 * k, 0), row.trimHex, 0));
	parts.push(part("Body", "primary", "block", v(2.2 * k, 0.8 * k, 2.6 * k), v(0, 1.3 * k, 0.1 * k), row.primaryHex, 1));
	parts.push(part("Cab", "primary", "block", v(1.5 * k, 1.0 * k, 1.2 * k), v(0, 2.2 * k, 0.6 * k), row.primaryHex, 1));
	parts.push(part("Roof", "secondary", "block", v(1.6 * k, 0.15 * k, 1.3 * k), v(0, 2.78 * k, 0.6 * k), row.secondaryHex, 2));
	parts.push(part("ToolArm", "trim", "block", v(0.3 * k, 0.3 * k, 1.0 * k), v(0, 1.0 * k, -1.6 * k), row.trimHex, 3));
	parts.push(part("Tool", "secondary", "block", v(2.4 * k, 1.0 * k, 0.25 * k), v(0, 0.8 * k, -2.15 * k), row.secondaryHex, 3));
	parts.push(part("CabPlate", "trim", "block", v(1.2 * k, 0.5 * k, 0.1 * k), v(0, 2.3 * k, -0.05 * k), row.trimHex, 4));
	parts.push(part("CabLight", "glow", "block", v(1.0 * k, 0.3 * k, 0.1 * k), v(0, 2.3 * k, -0.12 * k), eyeHex, 5));
	return parts;
}

/**
 * The Driftling body plan (bible 4.1): a dome (a sphere half sunk into a dark rim disc) floating on
 * four hanging tentacles, two eyes on the front of the dome and a small crown. 3.5 studs is 1.0.
 */
function buildDriftlingSpec(row: BotRow, eyeHex: string): Array<PartSpec> {
	const k = row.heightStuds / 3.5;
	const rimY = 1.8 * k;
	const r = 1.1 * k;
	const parts = new Array<PartSpec>();
	for (let i = 0; i < 4; i++) {
		const angle = math.rad(45 + i * 90);
		const x = math.cos(angle) * 0.55 * k;
		const z = math.sin(angle) * 0.55 * k;
		parts.push(
			part(`Tentacle${i + 1}`, "secondary", "block", v(0.3 * k, 1.6 * k, 0.3 * k), v(x, 0.85 * k, z), row.secondaryHex, 0, v(z * 12, 0, -x * 12)),
		);
	}
	parts.push(part("Belly", "secondary", "cylinder", v(0.3 * k, 1.6 * k, 1.6 * k), v(0, rimY - 0.15 * k, 0), row.secondaryHex, 1, v(0, 0, 90)));
	parts.push(part("Dome", "primary", "ball", v(2 * r, 2 * r, 2 * r), v(0, rimY + 0.2 * k, 0), row.primaryHex, 1));
	parts.push(part("Rim", "trim", "cylinder", v(0.25 * k, 2.3 * k, 2.3 * k), v(0, rimY - 0.05 * k, 0), row.trimHex, 2, v(0, 0, 90)));
	parts.push(part("Crown", "trim", "ball", v(0.4 * k, 0.4 * k, 0.4 * k), v(0, rimY + 0.2 * k + r, 0), row.trimHex, 3));
	for (const side of [-1, 1]) {
		parts.push(
			part(side < 0 ? "EyeL" : "EyeR", "glow", "ball", v(0.34 * k, 0.34 * k, 0.34 * k), v(side * 0.38 * k, rimY + 0.55 * k, -r + 0.05 * k), eyeHex, 5),
		);
	}
	return parts;
}

/**
 * The Scuttler body plan (bible 4.1): a low wedge body wider than tall, a secondary shell on top,
 * a dark frame underneath, splayed legs in pairs, two round eyes on one dark plate on the front
 * slope and one asymmetric antenna. Every size scales with the row's height (2.5 studs is 1.0).
 */
function buildScuttlerSpec(row: BotRow, eyeHex: string): Array<PartSpec> {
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

	const legPairs = fallbackLegs(row) / 2;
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
	parts.push({
		name: "EyePlate",
		slot: "trim",
		shape: "block",
		size: v(1.7 * k, 0.55 * k, 0.12 * k),
		offset: v(0, eyeY, frontZ - 0.06 * k),
		rotationDeg: NO_ROTATION,
		colorHex: row.trimHex,
		revealOrder: 4,
	});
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
 * The Walker body plan (bible 4.1): a top-heavy box torso on two thick legs with wide feet, a
 * pack on the back, one wide visor on a dark plate and an antenna. 4.5 studs is 1.0.
 */
function buildWalkerSpec(row: BotRow, eyeHex: string): Array<PartSpec> {
	const k = row.heightStuds / 4.5;
	const legH = 1.7 * k;
	const hipY = legH + 0.15 * k;
	const torsoH = 2.1 * k;
	const torsoY = hipY + 0.2 * k + torsoH / 2;
	const frontZ = -0.95 * k;
	const parts = new Array<PartSpec>();
	parts.push({
		name: "Hips",
		slot: "trim",
		shape: "block",
		size: v(1.9 * k, 0.45 * k, 1.2 * k),
		offset: v(0, hipY, 0),
		rotationDeg: NO_ROTATION,
		colorHex: row.trimHex,
		revealOrder: 0,
	});
	parts.push({
		name: "Torso",
		slot: "primary",
		shape: "block",
		size: v(2.5 * k, torsoH, 1.8 * k),
		offset: v(0, torsoY, 0),
		rotationDeg: NO_ROTATION,
		colorHex: row.primaryHex,
		revealOrder: 1,
	});
	parts.push({
		name: "Pack",
		slot: "secondary",
		shape: "block",
		size: v(1.5 * k, 1.1 * k, 0.6 * k),
		offset: v(0, torsoY - 0.1 * k, 1.15 * k),
		rotationDeg: NO_ROTATION,
		colorHex: row.secondaryHex,
		revealOrder: 2,
	});
	for (const side of [-1, 1]) {
		parts.push({
			name: side < 0 ? "Leg1" : "Leg2",
			slot: "secondary",
			shape: "block",
			size: v(0.65 * k, legH, 0.7 * k),
			offset: v(side * 0.65 * k, legH / 2 + 0.2 * k, 0),
			rotationDeg: NO_ROTATION,
			colorHex: row.secondaryHex,
			revealOrder: 3,
		});
		parts.push({
			name: side < 0 ? "Foot1" : "Foot2",
			slot: "trim",
			shape: "block",
			size: v(0.9 * k, 0.4 * k, 1.2 * k),
			offset: v(side * 0.68 * k, 0.2 * k, -0.15 * k),
			rotationDeg: NO_ROTATION,
			colorHex: row.trimHex,
			revealOrder: 3,
		});
	}
	const visorY = torsoY + 0.45 * k;
	parts.push({
		name: "VisorPlate",
		slot: "trim",
		shape: "block",
		size: v(1.9 * k, 0.5 * k, 0.12 * k),
		offset: v(0, visorY, frontZ - 0.06 * k),
		rotationDeg: NO_ROTATION,
		colorHex: row.trimHex,
		revealOrder: 4,
	});
	parts.push({
		name: "Antenna",
		slot: "trim",
		shape: "cylinder",
		size: v(0.9 * k, 0.12 * k, 0.12 * k),
		offset: v(0.8 * k, torsoY + torsoH / 2 + 0.4 * k, 0.4 * k),
		rotationDeg: v(0, 0, 75),
		colorHex: row.trimHex,
		revealOrder: 4,
	});
	parts.push({
		name: "Visor",
		slot: "glow",
		shape: "block",
		size: v(1.6 * k, 0.26 * k, 0.1 * k),
		offset: v(0, visorY, frontZ - 0.16 * k),
		rotationDeg: NO_ROTATION,
		colorHex: eyeHex,
		revealOrder: 5,
	});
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

/** KZ-4's colours (art/design/palette.json "kz4"): dark green body, mint panels, mint-white glow. */
const KZ4_PRIMARY = "#12241D";
const KZ4_MINT = "#46E6A1";
const KZ4_GLOW = "#B8FFD9";
const KZ4_TRIM = "#343A4E";

/** Name of the ticker visor part in the KZ-4 and stall fallbacks (the client animates it). */
export const TICKER_PART = "Ticker";

/**
 * The fallback for the kz4 model: Broker Unit KZ-4, a 4-stud counter-height kiosk with a mint
 * stripe, four small arms and a flat head with a ticker-strip visor (bible 4: KZ-4). 10 parts.
 */
export function buildKz4Spec(): Array<PartSpec> {
	const arm = (name: string, x: number, y: number): PartSpec => ({
		name,
		slot: "trim",
		shape: "block",
		size: v(0.3, 0.3, 1.0),
		offset: v(x, y, -0.5),
		rotationDeg: NO_ROTATION,
		colorHex: KZ4_TRIM,
		revealOrder: 2,
	});
	return [
		{ name: "Body", slot: "primary", shape: "block", size: v(2.4, 2.2, 1.6), offset: v(0, 1.1, 0), rotationDeg: NO_ROTATION, colorHex: KZ4_PRIMARY, revealOrder: 0 },
		{ name: "Stripe", slot: "secondary", shape: "block", size: v(2.46, 0.3, 1.66), offset: v(0, 1.6, 0), rotationDeg: NO_ROTATION, colorHex: KZ4_MINT, revealOrder: 1 },
		{ name: "Neck", slot: "trim", shape: "cylinder", size: v(0.5, 0.5, 0.5), offset: v(0, 2.45, 0), rotationDeg: UPRIGHT, colorHex: KZ4_TRIM, revealOrder: 1 },
		{ name: "Head", slot: "primary", shape: "block", size: v(3.0, 1.0, 1.4), offset: v(0, 3.2, 0), rotationDeg: NO_ROTATION, colorHex: KZ4_PRIMARY, revealOrder: 1 },
		{ name: "Brow", slot: "secondary", shape: "block", size: v(3.04, 0.2, 1.44), offset: v(0, 3.65, 0), rotationDeg: NO_ROTATION, colorHex: KZ4_MINT, revealOrder: 2 },
		{ name: TICKER_PART, slot: "glow", shape: "block", size: v(2.6, 0.35, 0.1), offset: v(0, 3.15, -0.72), rotationDeg: NO_ROTATION, colorHex: KZ4_GLOW, revealOrder: 3 },
		arm("ArmUpperLeft", -1.35, 1.95),
		arm("ArmUpperRight", 1.35, 1.95),
		arm("ArmLowerLeft", -1.35, 1.3),
		arm("ArmLowerRight", 1.35, 1.3),
	];
}

/**
 * The fallback for the kz4_exchange_stall prop: a 7-stud kiosk with a counter in front (toward
 * -Z), a back wall, two posts, a mint canopy and a ticker strip under the canopy. KZ-4 stands
 * behind the counter. 10 parts.
 */
export function buildExchangeStallSpec(): Array<PartSpec> {
	const post = (name: string, x: number): PartSpec => ({
		name,
		slot: "trim",
		shape: "block",
		size: v(0.4, 6.6, 0.4),
		offset: v(x, 3.3, -2.9),
		rotationDeg: NO_ROTATION,
		colorHex: KZ4_TRIM,
		revealOrder: 0,
	});
	return [
		{ name: "Counter", slot: "primary", shape: "block", size: v(6, 2.2, 1.4), offset: v(0, 1.1, -1.8), rotationDeg: NO_ROTATION, colorHex: "#E6E2D6", revealOrder: 0 },
		{ name: "CounterTop", slot: "trim", shape: "block", size: v(6.4, 0.2, 1.8), offset: v(0, 2.3, -1.8), rotationDeg: NO_ROTATION, colorHex: KZ4_TRIM, revealOrder: 0 },
		{ name: "BackWall", slot: "trim", shape: "block", size: v(7, 5.6, 0.4), offset: v(0, 2.8, 3.0), rotationDeg: NO_ROTATION, colorHex: KZ4_TRIM, revealOrder: 0 },
		post("PostLeft", -3.3),
		post("PostRight", 3.3),
		{ name: "Canopy", slot: "secondary", shape: "block", size: v(7, 0.4, 6.4), offset: v(0, 6.8, 0), rotationDeg: NO_ROTATION, colorHex: KZ4_MINT, revealOrder: 1 },
		{ name: "TickerBezel", slot: "trim", shape: "block", size: v(6.6, 0.8, 0.2), offset: v(0, 6.1, -3.05), rotationDeg: NO_ROTATION, colorHex: KZ4_TRIM, revealOrder: 1 },
		{ name: TICKER_PART, slot: "glow", shape: "block", size: v(6.2, 0.4, 0.1), offset: v(0, 6.1, -3.18), rotationDeg: NO_ROTATION, colorHex: KZ4_GLOW, revealOrder: 2 },
		{ name: "Screen", slot: "glass", shape: "block", size: v(1.4, 0.9, 0.1), offset: v(1.9, 2.9, -2.4), rotationDeg: v(-20, 0, 0), colorHex: "#0E0824", revealOrder: 2 },
		{ name: "Till", slot: "glow", shape: "block", size: v(0.8, 0.2, 0.5), offset: v(-1.9, 2.5, -1.8), rotationDeg: NO_ROTATION, colorHex: KZ4_GLOW, revealOrder: 2 },
	];
}

/**
 * The fallback for the beacon_mast prop (Salvage Drive): a lattice mast on a dark base with two
 * bone bands, a dark glass name panel halfway up and a glowing lamp on top, where the Bonus Storm
 * sparks rise from. About 14 studs tall; 7 parts. Hull metals plus the cyan lamp (bible 4.4).
 */
export function buildBeaconMastSpec(): Array<PartSpec> {
	const band = (name: string, y: number): PartSpec => ({
		name,
		slot: "secondary",
		shape: "cylinder",
		size: v(0.5, 1.6, 1.6),
		offset: v(0, y, 0),
		rotationDeg: UPRIGHT,
		colorHex: "#E6E2D6",
		revealOrder: 2,
	});
	return [
		{
			name: "Base",
			slot: "trim",
			shape: "block",
			size: v(4, 0.6, 4),
			offset: v(0, 0.3, 0),
			rotationDeg: NO_ROTATION,
			colorHex: "#343A4E",
			revealOrder: 0,
		},
		{
			name: "Mast",
			slot: "primary",
			shape: "cylinder",
			size: v(12.4, 1, 1),
			offset: v(0, 6.8, 0),
			rotationDeg: UPRIGHT,
			colorHex: "#8C97AF",
			revealOrder: 1,
		},
		band("BandLow", 4),
		band("BandHigh", 11),
		{
			name: "Panel",
			slot: "glass",
			shape: "block",
			size: v(3.2, 2, 0.3),
			offset: v(0, 7.5, -0.7),
			rotationDeg: NO_ROTATION,
			colorHex: "#1B1E2B",
			revealOrder: 3,
		},
		{
			name: "Cap",
			slot: "trim",
			shape: "cylinder",
			size: v(0.4, 2, 2),
			offset: v(0, 13.2, 0),
			rotationDeg: UPRIGHT,
			colorHex: "#5C6680",
			revealOrder: 2,
		},
		{
			name: "Lamp",
			slot: "glow",
			shape: "ball",
			size: v(1.4, 1.4, 1.4),
			offset: v(0, 14, 0),
			rotationDeg: NO_ROTATION,
			colorHex: "#3FF0FF",
			revealOrder: 3,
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
