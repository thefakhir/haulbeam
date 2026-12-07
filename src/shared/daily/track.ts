// Which cell the runner stands in, from the character's position: floor(pos / 4) with
// hysteresis, so standing on a cell edge does not flicker between two cells. A jump of more than
// one cell (a frame hitch) becomes orthogonal steps, so every intent the client sends is to an
// orthogonally adjacent cell. Pure: no Roblox services.

/** Studs past a cell edge before the runner counts as in the next cell. */
export const HYSTERESIS_STUDS = 0.6;

/**
 * The tracked cell for fractional cell coordinates (fx, fy) (world position / 4). The current
 * cell is kept until the position is HYSTERESIS_STUDS / 4 into another cell.
 */
export function trackCell(current: { x: number; y: number }, fx: number, fy: number): { x: number; y: number } {
	const h = HYSTERESIS_STUDS / 4;
	const inside = (v: number, c: number) => v >= c - h && v < c + 1 + h;
	if (inside(fx, current.x) && inside(fy, current.y)) return current;
	return { x: math.floor(fx), y: math.floor(fy) };
}

/**
 * Orthogonal single steps from `from` to `to`, x first then y, or y first when `yFirst`. The
 * client tries the order whose first step is walkable for it.
 */
export function orthogonalSteps(from: { x: number; y: number }, to: { x: number; y: number }, yFirst = false): Array<{ x: number; y: number }> {
	const out = new Array<{ x: number; y: number }>();
	let x = from.x;
	let y = from.y;
	const stepX = () => {
		while (x !== to.x) {
			x += to.x > x ? 1 : -1;
			out.push({ x, y });
		}
	};
	const stepY = () => {
		while (y !== to.y) {
			y += to.y > y ? 1 : -1;
			out.push({ x, y });
		}
	};
	if (yFirst) {
		stepY();
		stepX();
	} else {
		stepX();
		stepY();
	}
	return out;
}

/** The facing direction snapped to one of the four: a unit step in course cells. */
export function snapFacing(lookX: number, lookZ: number): { dx: number; dy: number } {
	// World -Z is course north (+y).
	if (math.abs(lookX) >= math.abs(lookZ)) return { dx: lookX >= 0 ? 1 : -1, dy: 0 };
	return { dx: 0, dy: lookZ <= 0 ? 1 : -1 };
}
