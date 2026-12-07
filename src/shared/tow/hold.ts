// Hold-to-tow state for the local player. Pure: no Roblox APIs, so it runs in Lune specs.
// Used by the client's TowInput controller; the server makes the real decisions.
//
// Holding BEAM (E, left mouse or the touch button) asks the server to lock the targeted wreck.
// Releasing it drops the wreck. Server replies move the state on. Each step returns the
// effects the controller must carry out, so the controller stays a thin shell.

export type HoldState =
	| { readonly kind: "idle" }
	| { readonly kind: "locking"; readonly wreckId: string }
	| { readonly kind: "towing"; readonly wreckId: string };

export type HoldEvent =
	| { readonly kind: "press"; readonly targetId: string | undefined }
	| { readonly kind: "release" }
	| { readonly kind: "locked"; readonly wreckId: string }
	| { readonly kind: "rejected"; readonly wreckId: string }
	| { readonly kind: "dropped"; readonly wreckId: string }
	| { readonly kind: "overloaded"; readonly wreckId: string }
	| { readonly kind: "docked"; readonly wreckId: string };

export type HoldEffect =
	| { readonly kind: "sendLock"; readonly wreckId: string }
	| { readonly kind: "sendDrop"; readonly wreckId: string }
	| { readonly kind: "showBeam"; readonly wreckId: string }
	| { readonly kind: "hideBeam" }
	| { readonly kind: "toast" }
	| { readonly kind: "bzzt" };

export interface HoldStep {
	readonly state: HoldState;
	readonly effects: ReadonlyArray<HoldEffect>;
}

export const IDLE: HoldState = { kind: "idle" };

function currentId(state: HoldState): string | undefined {
	return state.kind === "idle" ? undefined : state.wreckId;
}

export function stepHold(state: HoldState, event: HoldEvent): HoldStep {
	switch (event.kind) {
		case "press": {
			if (state.kind !== "idle" || event.targetId === undefined) return { state, effects: [] };
			const wreckId = event.targetId;
			// The beam shows at once toward the target; it hides again if the server says no.
			return {
				state: { kind: "locking", wreckId },
				effects: [
					{ kind: "sendLock", wreckId },
					{ kind: "showBeam", wreckId },
				],
			};
		}
		case "release": {
			const id = currentId(state);
			if (id === undefined) return { state, effects: [] };
			return { state: IDLE, effects: [{ kind: "sendDrop", wreckId: id }, { kind: "hideBeam" }] };
		}
		case "locked": {
			if (state.kind === "locking" && state.wreckId === event.wreckId) {
				return { state: { kind: "towing", wreckId: event.wreckId }, effects: [] };
			}
			if (state.kind === "towing" && state.wreckId === event.wreckId) return { state, effects: [] };
			// A lock we no longer want (released early, or a different wreck): let it go.
			return { state, effects: [{ kind: "sendDrop", wreckId: event.wreckId }] };
		}
		case "rejected":
		case "dropped": {
			if (currentId(state) !== event.wreckId) return { state, effects: [] };
			return { state: IDLE, effects: [{ kind: "hideBeam" }] };
		}
		case "overloaded": {
			// The beam overloaded and the server dropped the wreck: the bzzt plays even if the
			// button was released in the same moment.
			if (currentId(state) !== event.wreckId) return { state, effects: [{ kind: "bzzt" }] };
			return { state: IDLE, effects: [{ kind: "hideBeam" }, { kind: "bzzt" }] };
		}
		case "docked": {
			// The "+1" shows for any dock the server confirms for this player, even if the
			// button was released in the same moment.
			if (currentId(state) !== event.wreckId) return { state, effects: [{ kind: "toast" }] };
			return { state: IDLE, effects: [{ kind: "hideBeam" }, { kind: "toast" }] };
		}
	}
}
