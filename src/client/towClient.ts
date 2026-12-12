// Wires the slice-1 client together: drifting wrecks, the BEAM toggle, the beam, the "+1"
// toast, (slice 1b) the Settings screen and the first-time guide. Slice 3 adds tension: each
// frame of a tow the client computes the same tension as the server, tints the beam and passes it to the tension bar.
// Nothing that takes input or shows UI starts before the server marks the player
// Ready (world built, profile loaded, character spawned).

import { Players, UserInputService } from "@rbxts/services";
import { TOW } from "shared/content/generated";
import { DAILY_ATTR } from "shared/daily/contract";
import { ATTR_READY, TOW_ATTR } from "shared/tow/contract";
import { OverloadLatch, ReelRope, shownTension, tensionOf } from "shared/tow/tension";
import { beamWanted } from "shared/ui/beamWanted";
import { createBeamFx } from "./controllers/BeamFx";
import { characterRoot, startTowInput } from "./controllers/TowInput";
import { startWreckDrift } from "./controllers/WreckDrift";
import { createTowNet } from "./net/towNet";
import { BeamButton, createBeamButton } from "./ui/BeamButton";
import { createDockToast } from "./ui/DockToast";
import { onMenuChange, openMenuId } from "./ui/MenuRail";
import { createSettings } from "./ui/Settings";
import { startTutorialGuide } from "./ui/TutorialGuide";

/** Slice 3 hooks: the tension view and the overload bzzt (see trainingClient). */
export interface TowHooks {
	/** Every frame while towing: the tension and the wreck's mass band; undefined when not towing. */
	readonly onTension: (tension: number | undefined, band: string) => void;
	readonly onOverload: () => void;
	/** True in Lite mode: the beam drops its tension jitter and flicker. */
	readonly isLite: () => boolean;
}

function waitForReady(player: Player): void {
	while (player.GetAttribute(ATTR_READY) !== true) {
		player.GetAttributeChangedSignal(ATTR_READY).Wait();
	}
}

export function startTowClient(hooks?: TowHooks): void {
	const player = Players.LocalPlayer;
	// Wrecks drift for everyone from the start; they are part of the world, not the UI.
	const drift = startWreckDrift();

	task.spawn(() => {
		waitForReady(player);

		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamHud";
		gui.ResetOnSpawn = false;
		gui.IgnoreGuiInset = false;
		gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
		// Above the rare-catch feed (HaulbeamFeed, 0), so BEAM draws and takes taps over it; below
		// the menu panels (5). BEAM also steps aside while any menu is open (syncButton), since
		// not every menu panel's ScreenGui sits above this one.
		gui.DisplayOrder = 1;
		gui.Parent = player.WaitForChild("PlayerGui");

		const toast = createDockToast(gui);
		createSettings(gui);
		const beam = createBeamFx(characterRoot);
		// The rope of the current tow, reeling in like the server's, and its overload latch, which
		// mirrors the server's hysteresis (shared/tow/tension).
		let reel: { wreckId: string; rope: ReelRope; latch: OverloadLatch } | undefined;
		let button: BeamButton | undefined;
		let towing = false;
		const input = startTowInput({
			drift,
			beam,
			net: createTowNet(),
			onDocked: () => toast.pop(),
			onOverload: () => hooks?.onOverload(),
			onState: (state) => {
				towing = state.kind !== "idle";
				button?.setTowing(towing);
			},
			onTowFrame: (wreckId) => {
				const part = wreckId !== undefined ? drift.getPhysicalPart(wreckId) : undefined;
				const root = characterRoot();
				if (part === undefined || root === undefined || wreckId === undefined) {
					if (wreckId === undefined) reel = undefined;
					hooks?.onTension(undefined, "");
					return;
				}
				// Same formula and numbers as the server (shared/tow/tension, set on the wreck at lock).
				const rope = part.GetAttribute(TOW_ATTR.rope);
				const tolerance = part.GetAttribute(TOW_ATTR.tolerance);
				const band = part.GetAttribute(TOW_ATTR.band);
				if (!typeIs(rope, "number") || !typeIs(tolerance, "number")) return;
				if (reel === undefined || reel.wreckId !== wreckId) {
					reel = { wreckId, rope: new ReelRope(rope), latch: new OverloadLatch(TOW) };
				}
				const d = root.Position.sub(part.Position).Magnitude;
				const raw = tensionOf(d, reel.rope.update(d), tolerance);
				const tension = shownTension(raw, reel.latch.update(raw), TOW);
				beam.setTension(tension, hooks?.isLite() ?? false);
				hooks?.onTension(tension, typeIs(band, "string") ? band : "");
			},
		});

		// BEAM is off during a Daily Derelict run (no wrecks there, and its Reset and Leave buttons
		// sit bottom right) and while a menu is open (the ZONES and MY DOCK panels reach under it
		// on a phone). It comes back, showing the current tow state, when the run ends or the menu
		// closes. While a menu is open a touch player cannot drop a tow; closing it brings DROP back.
		let menuOpen = openMenuId() !== undefined;
		const syncButton = () => {
			const want = beamWanted({
				touch: UserInputService.TouchEnabled,
				dailyRunning: player.GetAttribute(DAILY_ATTR.running) === true,
				menuOpen,
			});
			if (want && button === undefined) {
				button = createBeamButton(gui, input.press);
				button.setTowing(towing);
			} else if (!want && button !== undefined) {
				button.destroy();
				button = undefined;
			}
		};
		syncButton();
		player.GetAttributeChangedSignal(DAILY_ATTR.running).Connect(syncButton);
		onMenuChange((open) => {
			menuOpen = open !== undefined;
			syncButton();
		});
		startTutorialGuide(gui, {
			target: input.target,
			localPart: (id) => drift.getLocalPart(id),
			towing: () => towing,
			heldWrecks: () => drift.getHeldWrecks(),
			isLite: () => hooks?.isLite() ?? false,
		});
	});
}
