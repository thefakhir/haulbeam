// Client performance helpers: Lite auto-detect and the perf_bucket report values.
// Pure: no Roblox services, so Lune specs can drive them with made-up frame times.
import { LiteSetting } from "shared/profile/schema";

/** Frame-rate buckets for perf_bucket (a small fixed set, for the analytics field limits). */
export const FPS_BUCKETS = ["lt20", "20to30", "30to45", "45to60", "60plus"] as const;
export type FpsBucket = (typeof FPS_BUCKETS)[number];

export const DEVICE_CLASSES = ["phone", "tablet", "desktop", "console"] as const;
export type DeviceClass = (typeof DEVICE_CLASSES)[number];

export function isFpsBucket(value: unknown): value is FpsBucket {
	return FPS_BUCKETS.includes(value as FpsBucket);
}

export function isDeviceClass(value: unknown): value is DeviceClass {
	return DEVICE_CLASSES.includes(value as DeviceClass);
}

export function fpsBucket(fps: number): FpsBucket {
	if (!(fps >= 20)) return "lt20";
	if (fps < 30) return "20to30";
	if (fps < 45) return "30to45";
	if (fps < 60) return "45to60";
	return "60plus";
}

/** Device class from input and screen: touch with a short side under 600 px is a phone. */
export function deviceClass(touch: boolean, gamepadOnly: boolean, shortSidePx: number): DeviceClass {
	if (gamepadOnly) return "console";
	if (touch) return shortSidePx < 600 ? "phone" : "tablet";
	return "desktop";
}

/**
 * Averages the frame rate over a sliding window of `windowSeconds`. Lite turns on by itself once a
 * full window averages below `minFps`, and stays on for the session (no flapping).
 */
export class LiteDetector {
	private elapsed = 0;
	private frames = 0;
	private tripped = false;
	private lastFps = 0;

	constructor(
		private readonly minFps: number,
		private readonly windowSeconds: number,
	) {}

	/** Feed one frame's duration in seconds. Returns true when auto Lite is (now) on. */
	sample(dt: number): boolean {
		if (dt > 0 && dt < 5) {
			this.elapsed += dt;
			this.frames += 1;
		}
		if (this.elapsed >= this.windowSeconds) {
			this.lastFps = this.frames / this.elapsed;
			if (this.lastFps < this.minFps) this.tripped = true;
			this.elapsed = 0;
			this.frames = 0;
		}
		return this.tripped;
	}

	/** Average frame rate of the last full window, 0 before the first one. */
	fps(): number {
		return this.lastFps;
	}

	autoLite(): boolean {
		return this.tripped;
	}
}

/** Whether Lite is in effect: the saved setting wins, "auto" follows the detector. */
export function liteActive(setting: LiteSetting, autoLite: boolean): boolean {
	if (setting === "on") return true;
	if (setting === "off") return false;
	return autoLite;
}

/** The next setting when the Lite button is pressed: auto -> on -> off -> auto. */
export function nextLiteSetting(setting: LiteSetting): LiteSetting {
	return setting === "auto" ? "on" : setting === "on" ? "off" : "auto";
}
