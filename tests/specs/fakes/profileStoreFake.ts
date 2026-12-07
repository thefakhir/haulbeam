// A ProfileStore stand-in for specs, over DataStoreFake. It follows the upstream semantics the
// game depends on (checked against @rbxts/profile-store 1.0.3, PLAN 2.2):
// - StartSessionAsync returns undefined while another session holds the key, unless Steal;
// - Save() fires OnSave, writes Data, then fires OnAfterSave(lastSavedData);
// - Save() on an inactive profile does nothing (upstream only warns);
// - when a session is stolen, the old profile goes inactive and fires OnSessionEnd, and its
//   OnAfterSave fires with the new owner's data (an unowned save);
// - EndSession saves once more, releases the lock and fires OnSessionEnd;
// - Reconcile fills keys missing from Data with copies from the template (nested tables too).
import { SignalLike } from "shared/profile/session";
import { deepCopy } from "shared/profile/schema";
import { DataStoreFake } from "./dataStoreFake";

export class FakeSignal<T extends Array<unknown> = []> implements SignalLike {
	private readonly listeners = new Array<(...args: T) => void>();
	Connect(listener: (...args: T) => void): { Disconnect(): void } {
		this.listeners.push(listener);
		const listeners = this.listeners;
		return {
			Disconnect() {
				const i = listeners.indexOf(listener);
				if (i >= 0) listeners.remove(i);
			},
		};
	}
	Fire(...args: T): void {
		for (const l of [...this.listeners]) l(...args);
	}
	count(): number {
		return this.listeners.size();
	}
}

interface Envelope {
	Data: unknown;
	UserIds: Array<number>;
	session?: number;
}

function reconcile(target: Map<unknown, unknown>, template: Map<unknown, unknown>): void {
	for (const [k, v] of template) {
		const have = target.get(k);
		if (have === undefined) target.set(k, deepCopy(v));
		else if (typeIs(have, "table") && typeIs(v, "table")) {
			reconcile(have as Map<unknown, unknown>, v as Map<unknown, unknown>);
		}
	}
}

export class FakeProfile<T extends object> {
	Data: T;
	UserIds = new Array<number>();
	readonly OnSave = new FakeSignal();
	readonly OnAfterSave = new FakeSignal<[T]>();
	readonly OnSessionEnd = new FakeSignal();
	saves = 0;
	private active = true;

	constructor(
		private readonly store: ProfileStoreFake<T>,
		readonly Key: string,
		readonly sessionId: number,
		data: T,
		userIds: Array<number>,
	) {
		this.Data = data;
		this.UserIds = userIds;
	}

	IsActive(): boolean {
		return this.active;
	}

	AddUserId(userId: number): void {
		if (!this.UserIds.includes(userId)) this.UserIds.push(userId);
	}

	Reconcile(): void {
		reconcile(this.Data as unknown as Map<unknown, unknown>, this.store.template as unknown as Map<unknown, unknown>);
	}

	Save(): void {
		if (!this.active) return;
		this.OnSave.Fire();
		this.store.write(this);
		this.saves += 1;
		this.OnAfterSave.Fire(deepCopy(this.Data));
	}

	EndSession(): void {
		if (!this.active) return;
		this.Save();
		this.active = false;
		this.store.release(this);
		this.OnSessionEnd.Fire();
	}

	/** Called by the store when another server steals the session. */
	lose(foreignData: T): void {
		if (!this.active) return;
		this.active = false;
		this.OnAfterSave.Fire(deepCopy(foreignData));
		this.OnSessionEnd.Fire();
	}
}

export class ProfileStoreFake<T extends object> {
	readonly ds = new DataStoreFake();
	private nextSession = 1;
	private readonly holders = new Map<string, FakeProfile<T>>();

	constructor(
		readonly name: string,
		readonly template: T,
	) {}

	/** Puts a raw save into the store, as an older or newer build would have left it. */
	seed(key: string, data: unknown, userIds: Array<number> = []): void {
		this.ds.SetAsync(key, { Data: data, UserIds: userIds });
	}

	StartSessionAsync(key: string, params?: { Steal?: boolean }): FakeProfile<T> | undefined {
		const holder = this.holders.get(key);
		if (holder && holder.IsActive() && params?.Steal !== true) return undefined;
		const env = this.ds.GetAsync(key) as Envelope | undefined;
		const data = (env === undefined ? deepCopy(this.template) : env.Data) as T;
		const profile = new FakeProfile(this, key, this.nextSession++, data, env?.UserIds ?? []);
		this.holders.set(key, profile);
		this.ds.SetAsync(key, { Data: deepCopy(data), UserIds: profile.UserIds, session: profile.sessionId });
		if (holder && holder.IsActive()) holder.lose(data);
		return profile;
	}

	write(profile: FakeProfile<T>): void {
		if (this.holders.get(profile.Key) !== profile) return;
		this.ds.SetAsync(profile.Key, { Data: deepCopy(profile.Data), UserIds: profile.UserIds, session: profile.sessionId });
	}

	release(profile: FakeProfile<T>): void {
		if (this.holders.get(profile.Key) === profile) this.holders.delete(profile.Key);
	}

	/** The saved Data for a key, for assertions. */
	saved(key: string): T | undefined {
		const env = this.ds.peek(key) as Envelope | undefined;
		return env?.Data as T | undefined;
	}
}
