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

/**
 * The client's moves in flight: the cell the server last confirmed, and the cells asked for since
 * (oldest first). The client steps from the newest of them, so a state snapshot that answers an
 * earlier move never sends it back to a cell it has already left.
 */
export interface PendingMoves {
	readonly confirmed: { x: number; y: number };
	readonly pending: ReadonlyArray<{ x: number; y: number }>;
}

/** The cell the next step starts from: the newest move asked for, else the confirmed cell. */
export function predictedCell(p: PendingMoves): { x: number; y: number } {
	return p.pending[p.pending.size() - 1] ?? p.confirmed;
}

/**
 * Applies a state snapshot (the server's cell and the last intent's outcome) to the moves in
 * flight. An accepted snapshot at one of the pending cells confirms it and every move before it;
 * one at the confirmed cell (a grab or place answered while moves are in flight) changes nothing.
 * Anything else (a refusal, a reset to the checkpoint, a teleport) is a resync: the server's cell
 * becomes the only truth and the moves in flight are dropped. `resynced` tells the caller which.
 */
export function reconcileMoves(
	p: PendingMoves,
	server: { x: number; y: number },
	accepted: boolean,
): { moves: PendingMoves; resynced: boolean } {
	const same = (c: { x: number; y: number }) => c.x === server.x && c.y === server.y;
	if (accepted) {
		// The confirmed cell first: moves are answered in order, so an accepted snapshot there
		// answers something else, even when the runner is walking back to that cell.
		if (same(p.confirmed)) return { moves: p, resynced: false };
		for (let i = 0; i < p.pending.size(); i++) {
			if (same(p.pending[i])) {
				const rest = new Array<{ x: number; y: number }>();
				for (let j = i + 1; j < p.pending.size(); j++) rest.push(p.pending[j]);
				return { moves: { confirmed: server, pending: rest }, resynced: false };
			}
		}
	}
	return { moves: { confirmed: { x: server.x, y: server.y }, pending: [] }, resynced: true };
}
