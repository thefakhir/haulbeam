// TowInput: press E, the left mouse button or the touch BEAM button to tow; press again to let go.
//
// BEAM is a toggle (shared/tow/hold): one press locks the nearest wreck within beam range of the
// character (shared/tow/target), and the tow stays on with nothing held until the next press,
// the dock or a server drop. While towing, the moment the character steps into one of the
// player's dock bays (their own plot's bay or the central one, shared/tow/bay), or the wreck is
// in one, the client claims the dock; the server re-checks everything (and keeps checking for a
// moment if its view of the character lags) and answers on the TowEvent remote.
// Slice 5: the client also claims when the wreck sits in a Relay Pad the player owns; the server
// runs the same dock checks against the pad's bay.

import { Players, RunService, UserInputService } from "@rbxts/services";
import { DAILY_ATTR } from "shared/daily/contract";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { shouldClaimHome } from "shared/tow/bay";
import { HoldEffect, HoldEvent, HoldState, IDLE, stepHold } from "shared/tow/hold";
import { DEFAULT_TARGETING, pickTarget } from "shared/tow/target";
import { TRAINING_ATTR } from "shared/training/contract";
import { ZONE_ATTR, decodeRelayList } from "shared/zones/contract";
import { inOwnedRelayPad } from "shared/zones/relay";
import { BeamFx } from "./BeamFx";
import { WreckDriftController } from "./WreckDrift";
import { TowNet } from "client/net/towNet";

/**
 * Seconds between repeated dock claims for the same wreck while it stays in the bay. The server
 * keeps checking a claim itself for a moment after a soft refusal, so this is only a fallback.
 */
const CLAIM_RETRY_SECONDS = 1;

export interface TowInputDeps {
	readonly drift: WreckDriftController;
	readonly beam: BeamFx;
	readonly net: TowNet;
	readonly onDocked: () => void;
	/** The server dropped the wreck because the beam overloaded (slice 3: the bzzt). */
	readonly onOverload?: () => void;
	/** Every frame: the wreck being towed, or undefined when not towing (slice 3: tension FX). */
	readonly onTowFrame?: (wreckId: string | undefined) => void;
	/** After every state change (the touch button's label, the first-time guide). */
	readonly onState?: (state: HoldState) => void;
}

export interface TowInput {
	/** For the touch button: one press of BEAM (lock, or let go while towing). */
	readonly press: () => void;
	/** The current state of the toggle. */
	readonly state: () => HoldState;
	/** The wreck a press would lock now, or undefined (none in range, or already towing). */
	readonly target: () => string | undefined;
}

/** The local character's HumanoidRootPart, if spawned. */
export function characterRoot(): BasePart | undefined {
	const character = Players.LocalPlayer.Character;
	const root = character?.FindFirstChild("HumanoidRootPart");
	return root !== undefined && root.IsA("BasePart") ? root : undefined;
}

/** The local player's dock plot index, once the server has given one. */
function myPlot(): number | undefined {
	const plot = Players.LocalPlayer.GetAttribute(PLAYER_ATTR.plot);
	return typeIs(plot, "number") ? plot : undefined;
}

export function startTowInput(deps: TowInputDeps): TowInput {
	let state: HoldState = IDLE;
	let lastClaim = new Map<string, number>();
	/** The first claim of the current tow, to print how long the dock took. */
	let firstClaim: { wreckId: string; at: number } | undefined;

	function run(effects: ReadonlyArray<HoldEffect>) {
		for (const effect of effects) {
			switch (effect.kind) {
				case "sendLock":
					deps.net.lock(effect.wreckId);
					break;
				case "sendDrop":
					deps.net.drop(effect.wreckId);
					break;
				case "showBeam": {
					const target = deps.drift.getBeamAttachment(effect.wreckId);
					if (target !== undefined) deps.beam.show(target);
					break;
				}
				case "hideBeam":
					deps.beam.hide();
					break;
				case "toast":
					deps.onDocked();
					break;
				case "bzzt":
					deps.onOverload?.();
					break;
			}
		}
	}

	function dispatch(event: HoldEvent) {
		const before = state;
		const step = stepHold(state, event);
		state = step.state;
		run(step.effects);
		if (state !== before) deps.onState?.(state);
	}

	function currentTarget(): string | undefined {
		const root = characterRoot();
		if (root === undefined) return undefined;
		// The character's facing (not the camera's) only breaks near-ties.
		const look = root.CFrame.LookVector;
		const p = root.Position;
		// The range is the player's beam length (slice 3: the Beam Length upgrade).
		const range = Players.LocalPlayer.GetAttribute(TRAINING_ATTR.beamLength);
		const opts = typeIs(range, "number") && range > 0 ? { ...DEFAULT_TARGETING, range } : DEFAULT_TARGETING;
		return pickTarget({ x: p.X, y: p.Y, z: p.Z }, { x: look.X, y: look.Y, z: look.Z }, deps.drift.getTargets(), opts);
	}

	function press() {
		dispatch({ kind: "press", targetId: state.kind === "idle" ? currentTarget() : undefined });
	}

	// One press per key or click; releasing does nothing (the beam is a toggle). Input over UI
	// (gameProcessed) never counts.
	UserInputService.InputBegan.Connect((input, gameProcessed) => {
		if (gameProcessed) return;
		// In a Daily Derelict run, E grabs and places crates instead (DailyInput).
		if (Players.LocalPlayer.GetAttribute(DAILY_ATTR.running) === true) return;
		if (input.KeyCode === Enum.KeyCode.E || input.UserInputType === Enum.UserInputType.MouseButton1) press();
	});

	deps.net.onEvent((kind, wreckId) => {
		if (kind === "docked" && firstClaim !== undefined && firstClaim.wreckId === wreckId) {
			print(string.format("[Haulbeam] docked %s %.2f s after the first claim", wreckId, os.clock() - firstClaim.at));
			firstClaim = undefined;
		}
		dispatch({ kind, wreckId });
	});

	RunService.Heartbeat.Connect(() => {
		deps.onTowFrame?.(state.kind === "towing" ? state.wreckId : undefined);
		if (state.kind !== "towing") {
			if (lastClaim.size() > 0) lastClaim = new Map();
			return;
		}
		const wreckId = state.wreckId;
		// Once locked, the beam moves from the local copy to the server's physical wreck,
		// which may stream in a moment after the lock. show() is a no-op when nothing changed.
		const target = deps.drift.getBeamAttachment(wreckId);
		if (target !== undefined) deps.beam.show(target);

		const pos = deps.drift.getPhysicalPosition(wreckId);
		const wreck = pos !== undefined ? { x: pos.X, y: pos.Y, z: pos.Z } : undefined;
		const root = characterRoot();
		const character = root !== undefined ? { x: root.Position.X, y: root.Position.Y, z: root.Position.Z } : undefined;
		const inDock = shouldClaimHome(character, wreck, myPlot());
		const relays = inDock ? [] : decodeRelayList(Players.LocalPlayer.GetAttribute(ZONE_ATTR.relays));
		const onPad = !inDock && wreck !== undefined && relays.size() > 0 && inOwnedRelayPad(wreck, { relays });
		if (!inDock && !onPad) return;
		const now = os.clock();
		const last = lastClaim.get(wreckId);
		if (last !== undefined && now - last < CLAIM_RETRY_SECONDS) return;
		if (last === undefined) firstClaim = { wreckId, at: now };
		lastClaim.set(wreckId, now);
		deps.net.claimDock(wreckId);
	});

	return {
		press,
		state: () => state,
		target: () => (state.kind === "idle" ? currentTarget() : undefined),
	};
}
