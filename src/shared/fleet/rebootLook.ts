// The dock-to-bot moment as one timeline, in seconds after the dock lands, shared by the wreck's
// flight (client DockFlight), the bot's reboot reveal (client FleetView), the owner's reveal card
// (client collectionClient) and the time the server keeps the docked wreck (Tow.finishTow).
//
//   0.00  the wreck flies to a point just above its pad (or, at a far bay, drops onto the deck);
//   0.45  it lowers and settles onto the pad;
//   0.85  it fades out while the bot's parts fly in and click together;
//   1.90  the eyes light with a burst of the rarity colour;
//   2.10  the name card slides up and holds for 5 s.
//
// The reboot itself (parts in, eyes on, burst) runs from 0.85 to 2.35: 1.5 s, long enough to
// read on a phone. Pure: no Roblox services.

export const REBOOT_TIMELINE = {
	/** The wreck flies to the hover point above its rest point. */
	flyIn: 0.45,
	/** Studs above the rest point the flight ends at, before the settle. */
	hoverStuds: 2.5,
	/** Then it lowers onto the pad. */
	settle: 0.4,
	/** Then it fades out while the bot assembles. */
	fadeOut: 0.35,
	/** The bot's parts start to fly in, spread over assembleSpan in reveal order. */
	assembleAt: 0.85,
	assembleSpan: 0.75,
	/** Each part's own move from its start offset into place. */
	partMove: 0.28,
	/** Studs above and out from its place each part starts. */
	partRise: 1.8,
	partSpread: 1.4,
	/** The eyes light and the burst fires. */
	eyesAt: 1.9,
	/** How much the eyes swell when they light, and how long the burst takes. */
	eyePop: 1.6,
	burst: 0.45,
	/** The name card slides up, and how long it stays. */
	cardAt: 2.1,
	cardHold: 5,
} as const;

/** Seconds the docked wreck is on screen (flight, settle and fade): the server keeps it this long. */
export function dockFlightSeconds(): number {
	const t = REBOOT_TIMELINE;
	return t.flyIn + t.settle + t.fadeOut;
}

/** Seconds from the first part moving to the burst ending: the reboot moment players see. */
export function rebootMomentSeconds(): number {
	const t = REBOOT_TIMELINE;
	return t.eyesAt + t.burst - t.assembleAt;
}

/** A bot first seen later than this after its reboot is shown as it is, without the reveal. */
export const REVEAL_FRESH_SECONDS = REBOOT_TIMELINE.cardAt + 2;

/** When a part with this reveal order starts to move (orders run 0..maxOrder). */
export function partStartAt(order: number, maxOrder: number): number {
	const t = REBOOT_TIMELINE;
	if (maxOrder <= 0) return t.assembleAt;
	return t.assembleAt + (math.clamp(order, 0, maxOrder) / maxOrder) * t.assembleSpan;
}

/** Horizontal distance past which the wreck does not fly to its pad (a far bay or another dock). */
export const FAR_FLIGHT_STUDS = 60;

export interface FlightPoint {
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

/** One leg of the docked wreck's local flight. */
export interface FlightLeg {
	readonly to: FlightPoint;
	readonly seconds: number;
	/** "fly": a quick start, slowing in; "settle": a soft landing; "fade": fades out on the way. */
	readonly kind: "fly" | "settle" | "fade";
	/** True when the leg ends facing the pad (the bot's facing); false keeps the wreck's own turn. */
	readonly facePad: boolean;
}

/**
 * The docked wreck's flight. `target` is where the server says the bot stands, `lift` studs over
 * the pad top; `halfHeight` is half the wreck's height. Near its pad the wreck flies to a point
 * above the pad, lowers until it rests on the pad top, and fades as the bot assembles. Far from it
 * (a central bay, a pad across the deck) it drops onto the deck under it (`floorY`, or hoverStuds
 * lower when nothing is under it) and lifts away as it fades, so it never vanishes mid-air.
 */
export function dockFlightPlan(
	from: FlightPoint,
	target: FlightPoint,
	lift: number,
	halfHeight: number,
	floorY: number | undefined,
): ReadonlyArray<FlightLeg> {
	const t = REBOOT_TIMELINE;
	const dx = target.x - from.x;
	const dz = target.z - from.z;
	if (math.sqrt(dx * dx + dz * dz) <= FAR_FLIGHT_STUDS) {
		const rest = { x: target.x, y: target.y - lift + halfHeight, z: target.z };
		const hover = { x: rest.x, y: rest.y + t.hoverStuds, z: rest.z };
		return [
			{ to: hover, seconds: t.flyIn, kind: "fly", facePad: true },
			{ to: rest, seconds: t.settle, kind: "settle", facePad: true },
			{ to: rest, seconds: t.fadeOut, kind: "fade", facePad: true },
		];
	}
	const restY = floorY !== undefined ? floorY + halfHeight : from.y - t.hoverStuds;
	const rest = { x: from.x, y: math.min(from.y, restY), z: from.z };
	return [
		{ to: rest, seconds: t.flyIn + t.settle, kind: "settle", facePad: false },
		{ to: { x: rest.x, y: rest.y + t.hoverStuds, z: rest.z }, seconds: t.fadeOut, kind: "fade", facePad: false },
	];
}

/** The owner's reveal card: its size at scale 1, and the scale that fits a viewport this wide. */
export const REVEAL_CARD = {
	width: 420,
	height: 168,
	/** Pixels kept free on each side. */
	margin: 16,
	/** Never smaller than this (the smallest line, 17 px at scale 1, stays at about 12 px). */
	minScale: 0.7,
} as const;

export function revealCardScale(viewportWidth: number): number {
	const room = viewportWidth - REVEAL_CARD.margin * 2;
	return math.clamp(room / REVEAL_CARD.width, REVEAL_CARD.minScale, 1);
}
