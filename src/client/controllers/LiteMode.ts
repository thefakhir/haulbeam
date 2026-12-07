// Lite mode on the client: the saved setting (auto, on, off) from the server, plus the
// auto-detect that turns Lite on when the frame rate stays below dock.liteAutoFps. Also sends
// the perf_bucket report every dock.perfReportSeconds. Other controllers ask isLite() and
// listen with onChange(). The result is also copied into client/settings/lite, which slice 1b's
// ZoneLook and BeamFx read.
import { GuiService, Players, RunService, UserInputService, Workspace } from "@rbxts/services";
import { DOCK } from "shared/content/generated";
import { PLAYER_ATTR } from "shared/fleet/contract";
import { LiteDetector, deviceClass, fpsBucket, liteActive } from "shared/fleet/perf";
import { LiteSetting, isLiteSetting } from "shared/profile/schema";
import { FleetNet } from "../net/fleetNet";
import { setLite } from "../settings/lite";

export interface LiteMode {
	readonly isLite: () => boolean;
	readonly setting: () => LiteSetting;
	readonly onChange: (handler: (lite: boolean) => void) => void;
}

export function startLiteMode(net: FleetNet): LiteMode {
	const player = Players.LocalPlayer;
	const detector = new LiteDetector(DOCK.liteAutoFps, DOCK.liteAutoWindowSeconds);
	const handlers = new Array<(lite: boolean) => void>();
	let current = false;

	const saved = (): LiteSetting => {
		const value = player.GetAttribute(PLAYER_ATTR.lite);
		return isLiteSetting(value) ? value : "auto";
	};
	const update = () => {
		const lite = liteActive(saved(), detector.autoLite());
		if (lite === current) return;
		current = lite;
		setLite(lite);
		for (const h of handlers) task.spawn(h, lite);
	};
	player.GetAttributeChangedSignal(PLAYER_ATTR.lite).Connect(update);
	RunService.RenderStepped.Connect((dt) => {
		const before = detector.autoLite();
		if (detector.sample(dt) !== before) update();
	});

	task.spawn(() => {
		for (;;) {
			task.wait(DOCK.perfReportSeconds);
			const size = Workspace.CurrentCamera?.ViewportSize ?? new Vector2(1920, 1080);
			const device = deviceClass(
				UserInputService.TouchEnabled,
				GuiService.IsTenFootInterface(),
				math.min(size.X, size.Y),
			);
			net.reportPerf(fpsBucket(detector.fps()), device);
		}
	});
	update();

	return {
		isLite: () => current,
		setting: saved,
		onChange: (handler) => {
			handlers.push(handler);
		},
	};
}
