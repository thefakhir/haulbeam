// TowInput: hold E, the left mouse button or the touch BEAM button to tow.
//
// On press, the 25-stud auto-target cone (shared/tow/target) picks a wreck in front of the
// camera and the client asks the server to lock it. Releasing lets go. While towing, when the
// physical wreck is inside the dock bay, the client claims the dock; the server re-checks
// everything and answers on the TowEvent remote. The state rules live in shared/tow/hold.
// Slice 5: the client also claims when the wreck sits in a Relay Pad the player owns; the server
// runs the same dock checks against the pad's bay.

import { Players, RunService, UserInputService, Workspace } from "@rbxts/services";
import { DOCK_BAY_PART } from "shared/tow/contract";
import { HoldEffect, HoldEvent, HoldState, IDLE, stepHold } from "shared/tow/hold";
import { DEFAULT_CONE, pickTarget } from "shared/tow/target";
import { TRAINING_ATTR } from "shared/training/contract";
import { ZONE_ATTR, decodeRelayList } from "shared/zones/contract";
import { inOwnedRelayPad } from "shared/zones/relay";
import { BeamFx } from "./BeamFx";
import { WreckDriftController } from "./WreckDrift";
import { TowNet } from "client/net/towNet";

/** Seconds between repeated dock claims for the same wreck while it stays in the bay. */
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
}

export interface TowInput {
	/** For the touch button: start or stop holding BEAM. */
	readonly press: () => void;
	readonly release: () => void;
}

/** The local character's HumanoidRootPart, if spawned. */
export function characterRoot(): BasePart | undefined {
	const character = Players.LocalPlayer.Character;
	const root = character?.FindFirstChild("HumanoidRootPart");
	return root !== undefined && root.IsA("BasePart") ? root : undefined;
}

function insideBox(part: BasePart, point: Vector3): boolean {
	const rel = part.CFrame.PointToObjectSpace(point);
	const half = part.Size.div(2);
	return math.abs(rel.X) <= half.X && math.abs(rel.Y) <= half.Y && math.abs(rel.Z) <= half.Z;
}

export function startTowInput(deps: TowInputDeps): TowInput {
	let state: HoldState = IDLE;
	const held = new Set<string>();
	let lastClaim = new Map<string, number>();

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
		const step = stepHold(state, event);
		state = step.state;
		run(step.effects);
	}

	function currentTarget(): string | undefined {
		const root = characterRoot();
		if (root === undefined) return undefined;
		const camera = Workspace.CurrentCamera;
		const look = camera !== undefined ? camera.CFrame.LookVector : root.CFrame.LookVector;
		const p = root.Position;
		// The cone is as long as the player's beam (slice 3: the Beam Length upgrade).
		const range = Players.LocalPlayer.GetAttribute(TRAINING_ATTR.beamLength);
		const cone = typeIs(range, "number") && range > 0 ? { ...DEFAULT_CONE, range } : DEFAULT_CONE;
		return pickTarget({ x: p.X, y: p.Y, z: p.Z }, { x: look.X, y: look.Y, z: look.Z }, deps.drift.getTargets(), cone);
	}

	function down(source: string) {
		const wasHeld = held.size() > 0;
		held.add(source);
		if (!wasHeld) dispatch({ kind: "press", targetId: currentTarget() });
	}

	function up(source: string) {
		if (!held.has(source)) return;
		held.delete(source);
		if (held.size() === 0) dispatch({ kind: "release" });
	}

	UserInputService.InputBegan.Connect((input, gameProcessed) => {
		if (gameProcessed) return;
		if (input.KeyCode === Enum.KeyCode.E) down("key");
		else if (input.UserInputType === Enum.UserInputType.MouseButton1) down("mouse");
	});
	// Releases always count, even over UI, so the beam never sticks on.
	UserInputService.InputEnded.Connect((input) => {
		if (input.KeyCode === Enum.KeyCode.E) up("key");
		else if (input.UserInputType === Enum.UserInputType.MouseButton1) up("mouse");
	});
	UserInputService.WindowFocusReleased.Connect(() => {
		held.clear();
		dispatch({ kind: "release" });
	});

	deps.net.onEvent((kind, wreckId) => dispatch({ kind, wreckId }));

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

		const bay = Workspace.FindFirstChild(DOCK_BAY_PART);
		const pos = deps.drift.getPhysicalPosition(wreckId);
		if (pos === undefined) return;
		const inDock = bay !== undefined && bay.IsA("BasePart") && insideBox(bay, pos);
		const relays = decodeRelayList(Players.LocalPlayer.GetAttribute(ZONE_ATTR.relays));
		const onPad = !inDock && relays.size() > 0 && inOwnedRelayPad({ x: pos.X, y: pos.Y, z: pos.Z }, { relays });
		if (!inDock && !onPad) return;
		const now = os.clock();
		const last = lastClaim.get(wreckId);
		if (last !== undefined && now - last < CLAIM_RETRY_SECONDS) return;
		lastClaim.set(wreckId, now);
		deps.net.claimDock(wreckId);
	});

	return {
		press: () => down("touch"),
		release: () => up("touch"),
	};
}
