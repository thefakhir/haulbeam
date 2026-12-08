// KZ-4's idle: the ticker visor and the stall's ticker strip flicker through a fixed brightness
// pattern, like a scrolling price ticker (bible 4: KZ-4, "ticker visor"). Client only. In Lite
// mode the ticker holds its base colour and nothing updates. The server tags the ticker parts
// with the Ticker attribute (Exchange.ts); a rebuilt stall is picked up on the next step.
import { Workspace } from "@rbxts/services";
import { EXCHANGE_STALL, TICKER_ATTR } from "shared/exchange/contract";
import { LiteMode } from "./LiteMode";

/** Seconds per ticker step. */
const STEP_SECONDS = 0.15;
/** Brightness pattern (0 = dim, 1 = full glow): a burst, a pause, a short burst. */
const PATTERN: ReadonlyArray<number> = [1, 0.55, 1, 1, 0.55, 0.3, 0.3, 1, 0.7, 1, 0.3, 0.3];
const DIM = Color3.fromHex("#12241D");

interface TickerPart {
	readonly part: BasePart;
	readonly base: Color3;
	/** Phase offset so the visor and the strip do not blink together. */
	readonly phase: number;
}

function tickerParts(known: Map<BasePart, TickerPart>): Array<TickerPart> {
	const stall = Workspace.FindFirstChild(EXCHANGE_STALL);
	const out = new Array<TickerPart>();
	if (stall === undefined) return out;
	let n = 0;
	for (const d of stall.GetDescendants()) {
		if (!d.IsA("BasePart") || d.GetAttribute(TICKER_ATTR) !== true) continue;
		let t = known.get(d);
		if (t === undefined) {
			t = { part: d, base: d.Color, phase: n * 5 };
			known.set(d, t);
		}
		out.push(t);
		n += 1;
	}
	return out;
}

export function startKz4Ticker(lite: LiteMode): void {
	const known = new Map<BasePart, TickerPart>();
	let step = 0;
	task.spawn(() => {
		for (;;) {
			task.wait(STEP_SECONDS);
			step += 1;
			const parts = tickerParts(known);
			for (const t of parts) {
				if (lite.isLite()) {
					t.part.Color = t.base;
					continue;
				}
				const k = PATTERN[(step + t.phase) % PATTERN.size()];
				t.part.Color = DIM.Lerp(t.base, k);
			}
			// Forget parts that were destroyed (the stall is rebuilt once the art loads).
			for (const [part] of known) if (part.Parent === undefined) known.delete(part);
		}
	});
}
