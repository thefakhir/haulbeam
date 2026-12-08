// The "Wear space suit" setting: its saved value, the remote that changes it, and the order in
// which the server puts the suit on or takes it off a character. Pure: no Roblox services, so
// Lune specs run it.
//
// The setting is the wearer's own and other players see it: it is saved in the profile
// (settings.suit), published as a player attribute, and the server dresses or undresses that
// player's character, so the suit parts it builds replicate to everyone.

/** Player attribute holding the saved setting (true = wear the suit). Set by the server only. */
export const SUIT_ATTR = "WearSuit";

/** RemoteEvent the client fires with the new setting: SetSuit(on: boolean). */
export const SUIT_REMOTE = "SetSuit";

/** The setting when the profile has none yet: on. */
export const SUIT_DEFAULT = true;

/** The saved setting, read through this so a profile without the field counts as on. */
export function suitOn(settings: { readonly suit?: boolean } | undefined): boolean {
	const v = settings?.suit;
	return typeIs(v, "boolean") ? v : SUIT_DEFAULT;
}

/** The SetSuit payload: exactly one boolean, nothing else. */
export function parseSuitArgs(args: ReadonlyArray<unknown>): [boolean] | undefined {
	if (args.size() !== 1) return undefined;
	const on = args[0];
	return typeIs(on, "boolean") ? [on] : undefined;
}

export type SuitAction = "wear" | "remove";

/** Failed attempts in a row before the server stops trying, until the setting changes again. */
export const SUIT_MAX_FAILURES = 3;

/**
 * One character's suit state on the server. Putting the suit on or off yields (the body's look is
 * reapplied), so one action runs at a time per character; a change that arrives meanwhile is
 * remembered and done next, and only the newest wish counts (on, off, on runs at most one more
 * action, not three).
 *
 * Usage: want() on every setting change; then while next() returns an action: begin(), do it,
 * finish(ok).
 */
export class SuitSync {
	private desired: boolean | undefined;
	private worn = false;
	private running: SuitAction | undefined;
	private failures = 0;

	/** The player's setting changed (or became known). */
	want(on: boolean): void {
		if (this.desired !== on) this.failures = 0;
		this.desired = on;
	}

	/** The action to run now, or undefined: nothing to do, one is running, or it failed too often. */
	next(): SuitAction | undefined {
		if (this.running !== undefined || this.desired === undefined) return undefined;
		if (this.failures >= SUIT_MAX_FAILURES) return undefined;
		if (this.desired && !this.worn) return "wear";
		if (!this.desired && this.worn) return "remove";
		return undefined;
	}

	begin(action: SuitAction): void {
		this.running = action;
	}

	/**
	 * The running action ended. A failed wear is cleaned up by the caller, so the character counts
	 * as unsuited; a failed removal counts as still suited, so it is tried again.
	 */
	finish(ok: boolean): void {
		const action = this.running;
		this.running = undefined;
		if (action === undefined) return;
		if (ok) {
			this.worn = action === "wear";
			this.failures = 0;
		} else {
			this.worn = action === "remove";
			this.failures += 1;
		}
	}

	isWorn(): boolean {
		return this.worn;
	}

	isBusy(): boolean {
		return this.running !== undefined;
	}
}

/** What the Settings button shows. "saving" while a tap has not come back from the server yet. */
export type SuitToggleLabel = "on" | "off" | "saving";

/** Seconds a tap waits for the server before the button shows the saved value again. */
export const SUIT_SAVE_TIMEOUT = 3;

/**
 * The Settings button's state: a tap sends the opposite of the saved value and shows "saving"
 * until the saved value matches it or the wait runs out (a dropped send then shows the truth).
 */
export class SuitToggle {
	private pending: boolean | undefined;
	private sentAt = 0;

	/** A tap. Returns the value to send. */
	tap(saved: boolean, now: number): boolean {
		const want = !(this.pending ?? saved);
		this.pending = want;
		this.sentAt = now;
		return want;
	}

	label(saved: boolean, now: number): SuitToggleLabel {
		if (this.pending !== undefined && (this.pending === saved || now - this.sentAt > SUIT_SAVE_TIMEOUT)) {
			this.pending = undefined;
		}
		if (this.pending !== undefined) return "saving";
		return saved ? "on" : "off";
	}
}
