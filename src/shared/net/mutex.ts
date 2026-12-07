// The per-player economy mutex (PLAN 2.8): one economy operation at a time per player. A second
// call while one is running is refused, not queued. Pure: no Roblox services.

export type MutexResult<T> = { readonly ran: true; readonly value: T } | { readonly ran: false };

export class EconomyMutex {
	private readonly held = new Set<number>();

	isHeld(userId: number): boolean {
		return this.held.has(userId);
	}

	/**
	 * Runs fn while holding the player's lock. If the lock is held (fn of an earlier call has
	 * yielded), fn does not run. The lock is released even when fn throws; the error is re-raised.
	 */
	run<T>(userId: number, fn: () => T): MutexResult<T> {
		if (this.held.has(userId)) return { ran: false };
		this.held.add(userId);
		const [ok, value] = pcall(fn);
		this.held.delete(userId);
		if (!ok) error(value, 0);
		return { ran: true, value: value as T };
	}

	forget(userId: number): void {
		this.held.delete(userId);
	}
}
