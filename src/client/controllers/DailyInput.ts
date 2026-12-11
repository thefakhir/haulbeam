// Daily Derelict input: reports the runner's cell changes as move intents (orthogonal steps
// only), and E / X / the touch Grab button grabs the object in front or places the held one
// there. R / Y resets the room (on touch, the HUD's Reset room button); the HUD has Leave. Only runs while the DailyRunning attribute is set.
import { ContextActionService, Players, RunService } from "@rbxts/services";
import { HELD, walkable } from "@haulbeam/seeded-chunk-grid";
import { DAILY_ATTR, RunSnapshot, worldToCell } from "shared/daily/contract";
import { PendingMoves, orthogonalSteps, predictedCell, reconcileMoves, snapFacing, trackCell } from "shared/daily/track";
import { DailyNet } from "client/net/dailyNet";
import { DailyLocalWorld } from "./DailyLocalWorld";

const ACTION_USE = "HaulbeamDailyUse";
const ACTION_RESET = "HaulbeamDailyReset";
/** Most move intents sent in one frame (the remote allows 12/s with a burst of 12). */
const MAX_STEPS_PER_FRAME = 3;

export interface DailyInput {
	begin(slot: number): void;
	apply(snapshot: RunSnapshot): void;
	end(): void;
}

export function startDailyInput(net: DailyNet, world: DailyLocalWorld): DailyInput {
	let slot = 0;
	let active = false;
	/** The cell the server last confirmed and the moves in flight since; `cell` is the newest. */
	let moves: PendingMoves | undefined;
	let cell: { x: number; y: number } | undefined;
	let tracked: { x: number; y: number } | undefined;
	/** A tracked cell the server just refused: not asked for again until the runner moves on. */
	let refused: { x: number; y: number } | undefined;
	let conn: RBXScriptConnection | undefined;

	const root = (): BasePart | undefined => {
		const r = Players.LocalPlayer.Character?.FindFirstChild("HumanoidRootPart");
		return r !== undefined && r.IsA("BasePart") ? r : undefined;
	};

	function canWalk(x: number, y: number): boolean {
		const cur = world.current();
		if (!cur) return true;
		const lx = x - cur.x0;
		const ly = y - cur.y0;
		if (lx < 0 || ly < 0 || lx >= cur.w) return true; // outside the room: let the server decide
		const i = ly * cur.w + lx;
		if (i >= cur.board.kinds.size()) return true;
		return walkable(cur.board, cur.objects, i, { laserMargin: false });
	}

	function frame() {
		const r = root();
		if (!active || !r || !cell) return;
		const f = worldToCell(slot, r.Position.X, r.Position.Z);
		tracked = trackCell(tracked ?? cell, f.x, f.y);
		if (tracked.x === cell.x && tracked.y === cell.y) return;
		if (refused !== undefined) {
			if (tracked.x === refused.x && tracked.y === refused.y) return;
			refused = undefined;
		}
		let steps = orthogonalSteps(cell, tracked);
		if (steps.size() > 1 && !canWalk(steps[0].x, steps[0].y)) steps = orthogonalSteps(cell, tracked, true);
		const sent = moves ? [...moves.pending] : [];
		for (let i = 0; i < math.min(steps.size(), MAX_STEPS_PER_FRAME); i++) {
			net.send("move", steps[i].x, steps[i].y);
			cell = steps[i];
			sent.push(cell);
		}
		if (moves) moves = { confirmed: moves.confirmed, pending: sent };
	}

	function use(): void {
		const r = root();
		const cur = world.current();
		if (!r || !cur || !cell) return;
		const holding = cur.objects.includes(HELD);
		const face = snapFacing(r.CFrame.LookVector.X, r.CFrame.LookVector.Z);
		const front = { x: cell.x + face.dx, y: cell.y + face.dy };
		if (holding) {
			net.send("place", front.x, front.y);
			return;
		}
		// Grab: the object in front, else any adjacent one.
		const candidates = [front, { x: cell.x + 1, y: cell.y }, { x: cell.x - 1, y: cell.y }, { x: cell.x, y: cell.y + 1 }, { x: cell.x, y: cell.y - 1 }];
		for (const c of candidates) {
			const i = (c.y - cur.y0) * cur.w + (c.x - cur.x0);
			if (c.x - cur.x0 >= 0 && c.x - cur.x0 < cur.w && cur.objects.includes(i)) {
				net.send("grab", c.x, c.y);
				return;
			}
		}
	}

	function bind() {
		ContextActionService.BindActionAtPriority(
			ACTION_USE,
			(_, state) => {
				if (state === Enum.UserInputState.Begin) use();
				return Enum.ContextActionResult.Sink;
			},
			true,
			3000,
			Enum.KeyCode.E,
			Enum.KeyCode.ButtonX,
		);
		ContextActionService.SetTitle(ACTION_USE, "Grab");
		ContextActionService.BindActionAtPriority(
			ACTION_RESET,
			(_, state) => {
				if (state === Enum.UserInputState.Begin) net.send("reset", 0, 0);
				return Enum.ContextActionResult.Sink;
			},
			// No touch button: the HUD's Reset room button is the touch way (a second, small one
			// beside Grab showed only "Rese").
			false,
			3000,
			Enum.KeyCode.R,
			Enum.KeyCode.ButtonY,
		);
		ContextActionService.SetTitle(ACTION_RESET, "Reset");
	}

	return {
		begin(courseSlot) {
			slot = courseSlot;
			active = true;
			moves = undefined;
			cell = undefined;
			tracked = undefined;
			bind();
			conn?.Disconnect();
			conn = RunService.Heartbeat.Connect(frame);
		},
		apply(s) {
			// A snapshot that answers a move still in flight keeps the newer moves: stepping again
			// from the server's (older) cell would re-send moves the runner has already made.
			const server = { x: s.x, y: s.y };
			const r = moves ? reconcileMoves(moves, server, s.last === "") : { moves: { confirmed: server, pending: [] }, resynced: true };
			moves = r.moves;
			if (r.resynced) {
				// After a refusal, remember where the character was heading so it is not re-sent each
				// round trip (the server puts the character back on its cell).
				refused = s.last !== "" && tracked !== undefined ? tracked : undefined;
				cell = server;
				tracked = cell;
			} else {
				refused = undefined;
				cell = predictedCell(moves);
			}
			const holding = s.objects.some((o) => o.held);
			if (active) ContextActionService.SetTitle(ACTION_USE, holding ? "Place" : "Grab");
		},
		end() {
			active = false;
			conn?.Disconnect();
			conn = undefined;
			ContextActionService.UnbindAction(ACTION_USE);
			ContextActionService.UnbindAction(ACTION_RESET);
		},
	};
}

/** True while the local player is in a run. */
export function isRunning(): boolean {
	return Players.LocalPlayer.GetAttribute(DAILY_ATTR.running) === true;
}
