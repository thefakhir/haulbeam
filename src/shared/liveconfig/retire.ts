// Self-retire: a server whose content is older than the live config's minContentVersion warns its
// players for RETIRE_WARN_SECONDS, then kicks them with "Update available, please rejoin" so they
// rejoin on a current server. A backstop for the weekly "Migrate to latest update".
// - Only a config that was read and applied starts or cancels a retire; a failed read keeps the
//   last good config, so it can neither start one nor cancel one.
// - Lowering minContentVersion during the warning cancels it (an operator mistake can be undone).
//   Once the kick has happened the server stays retired.
// - Once retired the server refuses new joins with the same message. During the warning a
//   player may still join (and sees the countdown): refusing at the door while the server is
//   still up would likely route them straight back to it.
// Pure: no Roblox services.

export const RETIRE_WARN_SECONDS = 120;
export const RETIRE_MESSAGE = "Update available, please rejoin";

export type RetirePhase = "running" | "warning" | "retired";

export class RetireTimer {
	private phaseNow: RetirePhase = "running";
	private kickAtTime: number | undefined;

	constructor(private readonly contentVersion: number) {}

	phase(): RetirePhase {
		return this.phaseNow;
	}

	/** Server time of the kick while warning, else undefined. */
	kickAt(): number | undefined {
		return this.phaseNow === "warning" ? this.kickAtTime : undefined;
	}

	/** Whether a server built from `contentVersion` is too old for this minimum. */
	static outdated(contentVersion: number, minContentVersion: number): boolean {
		return minContentVersion > contentVersion;
	}

	/**
	 * Call after every applied config. Returns "started" when a warning begins, "cancelled" when
	 * one is called off, else undefined.
	 */
	onConfig(minContentVersion: number, now: number): "started" | "cancelled" | undefined {
		const outdated = RetireTimer.outdated(this.contentVersion, minContentVersion);
		if (this.phaseNow === "running" && outdated) {
			this.phaseNow = "warning";
			this.kickAtTime = now + RETIRE_WARN_SECONDS;
			return "started";
		}
		if (this.phaseNow === "warning" && !outdated) {
			this.phaseNow = "running";
			this.kickAtTime = undefined;
			return "cancelled";
		}
		return undefined;
	}

	/** Returns true exactly once: when the warning runs out and the players should be kicked. */
	tick(now: number): boolean {
		if (this.phaseNow !== "warning" || this.kickAtTime === undefined || now < this.kickAtTime) return false;
		this.phaseNow = "retired";
		return true;
	}

	/** New players are refused once the server has retired (not during the warning). */
	refusesJoins(): boolean {
		return this.phaseNow === "retired";
	}
}

/** "1:05" for 65 seconds; never negative. For the warning banner. */
export function formatCountdown(seconds: number): string {
	const s = math.max(0, math.ceil(seconds));
	const m = math.floor(s / 60);
	const rest = s % 60;
	return `${m}:${rest < 10 ? "0" : ""}${rest}`;
}
