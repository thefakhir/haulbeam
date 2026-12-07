// Lives under shared/ only so Lune specs (which run from ReplicatedStorage) can load it;
// the client does not use it.
// The server's overload check (PLAN 2.3). The server samples tension at 10 Hz from its own view
// of the character and the wreck, which reaches it 150-250 ms late and not evenly. So:
//   1. The raw tension is smoothed: smoothed moves toward each sample by tow.tensionSmoothing
//      per tenth of a second (scaled by the real time between samples).
//   2. Hysteresis: the beam counts as over once the smoothed tension rises above
//      tow.overloadTension, and stops counting only when it falls below
//      tow.overloadReleaseTension, so hovering at the line cannot dodge an overload.
//   3. The wreck drops when the time spent over adds up to tow.overloadSeconds within the last
//      tow.overloadWindowSeconds. Short strains (a sprint, a lag spike) never add up to that.
// Pure: no Roblox services.
import { TowConstants } from "shared/content/generated";

/** The smoothing step is defined per this many seconds (the 10 Hz sample rate). */
const SMOOTHING_STEP_SECONDS = 0.1;
/** A gap between samples longer than this counts as this long (a server stall). */
const MAX_SAMPLE_GAP_SECONDS = 0.5;

interface Span {
	readonly time: number;
	readonly seconds: number;
	readonly over: boolean;
}

export class TensionMonitor {
	private smoothedValue = 0;
	private overNow = false;
	private lastTime: number | undefined;
	/** Recent sample spans, oldest first, inside the overload window. */
	private readonly spans: Array<Span> = [];

	constructor(private readonly tow: TowConstants) {}

	/** Adds a raw tension sample at a time. Returns true when the beam has overloaded. */
	add(raw: number, now: number): boolean {
		const value = raw === raw && raw < math.huge ? math.max(0, raw) : 0;
		const last = this.lastTime;
		if (last !== undefined && !(now > last)) return this.overloaded();
		const dt = last === undefined ? 0 : math.min(now - last, MAX_SAMPLE_GAP_SECONDS);
		this.lastTime = now;

		const steps = last === undefined ? 1 : dt / SMOOTHING_STEP_SECONDS;
		const keep = math.pow(1 - this.tow.tensionSmoothing, steps);
		this.smoothedValue = value + (this.smoothedValue - value) * keep;

		if (!this.overNow && this.smoothedValue > this.tow.overloadTension) this.overNow = true;
		else if (this.overNow && this.smoothedValue < this.tow.overloadReleaseTension) this.overNow = false;

		if (dt > 0) this.spans.push({ time: now, seconds: dt, over: this.overNow });
		const cutoff = now - this.tow.overloadWindowSeconds;
		while (this.spans.size() > 0 && this.spans[0].time <= cutoff) {
			this.spans.shift();
		}
		return this.overloaded();
	}

	/** Seconds spent over within the window ending at the last sample. */
	overSeconds(): number {
		let total = 0;
		for (const s of this.spans) if (s.over) total += s.seconds;
		return total;
	}

	smoothed(): number {
		return this.smoothedValue;
	}

	isOver(): boolean {
		return this.overNow;
	}

	private overloaded(): boolean {
		return this.overSeconds() >= this.tow.overloadSeconds - 1e-9;
	}
}
