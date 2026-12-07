// When to read the live config, and what to keep when a read fails.
// - Reads at start, then every REFRESH_SECONDS, so every server follows a change within 5 minutes.
// - A "flags" MessagingService bump asks for a read now; bumps that arrive close together share
//   one read, at most one per BUMP_MIN_GAP_SECONDS, so a burst cannot drain the GetAsync budget.
//   A bump that arrives while a read is in flight (GetAsync yields) asks for one more read, so the
//   operator's change is never missed until the next 5-minute refresh.
// - Fail safe: a read error or a value that is not a table keeps the last good config (the
//   content defaults until the first good read) and retries after RETRY_SECONDS. A missing entry
//   is a good read: it means "no overrides", so the defaults apply (ops-config.sh never deletes
//   the entry). A table with one damaged field keeps that field's previous value (config.ts).
// Pure: no Roblox services. The server injects the read and the clock (src/server/services/Flags.ts).
import { Clock } from "shared/clock";
import { LiveConfig, defaultConfig, parseLiveConfig } from "./config";

export const REFRESH_SECONDS = 300;
export const BUMP_MIN_GAP_SECONDS = 10;
export const RETRY_SECONDS = 60;

/** What one DataStore read gave. */
export type ReadOutcome =
	| { readonly kind: "value"; readonly raw: unknown }
	| { readonly kind: "absent" }
	| { readonly kind: "error"; readonly message: string };

/**
 * - applied: the read gave a config and it is now current (from the store, or the defaults
 *   when the entry is missing).
 * - kept: the read failed or the value was unusable; the last good config stays.
 */
export type ApplyResult =
	| { readonly kind: "applied"; readonly config: LiveConfig; readonly warnings: ReadonlyArray<string> }
	| { readonly kind: "kept"; readonly config: LiveConfig; readonly reason: string };

export class LiveConfigState {
	private current: LiveConfig = defaultConfig();
	private nextReadAt: number;
	private lastReadAt: number | undefined;
	private bumpPending = false;
	/** True once any read has been applied (the store answered). */
	private everApplied = false;

	constructor(private readonly clock: Clock) {
		this.nextReadAt = clock.now();
	}

	config(): LiveConfig {
		return this.current;
	}

	/** True once a read from the store has been applied (false while running on defaults). */
	loaded(): boolean {
		return this.everApplied;
	}

	/** A bump arrived: read again soon (see BUMP_MIN_GAP_SECONDS). */
	requestBump(): void {
		this.bumpPending = true;
	}

	/** Whether a read is due now. */
	due(): boolean {
		const now = this.clock.now();
		if (now >= this.nextReadAt) return true;
		if (!this.bumpPending) return false;
		return this.lastReadAt === undefined || now >= this.lastReadAt + BUMP_MIN_GAP_SECONDS;
	}

	/** Takes the result of a read and schedules the next one. */
	apply(outcome: ReadOutcome): ApplyResult {
		const now = this.clock.now();
		this.lastReadAt = now;
		if (outcome.kind === "error") {
			this.nextReadAt = now + RETRY_SECONDS;
			return { kind: "kept", config: this.current, reason: `read failed: ${outcome.message}` };
		}
		if (outcome.kind === "absent") {
			this.current = defaultConfig();
			this.everApplied = true;
			this.nextReadAt = now + REFRESH_SECONDS;
			return { kind: "applied", config: this.current, warnings: [] };
		}
		const parsed = parseLiveConfig(outcome.raw, this.current);
		if (parsed === undefined) {
			this.nextReadAt = now + RETRY_SECONDS;
			return { kind: "kept", config: this.current, reason: "the stored value is not a table" };
		}
		this.current = parsed.config;
		this.everApplied = true;
		this.nextReadAt = now + REFRESH_SECONDS;
		return { kind: "applied", config: this.current, warnings: parsed.warnings };
	}

	/**
	 * Reads now if a read is due. Returns undefined when nothing was due. The pending bump is
	 * cleared before the read starts, so a bump that arrives while `read` yields stays pending.
	 */
	poll(read: () => ReadOutcome): ApplyResult | undefined {
		if (!this.due()) return undefined;
		this.bumpPending = false;
		return this.apply(read());
	}
}
