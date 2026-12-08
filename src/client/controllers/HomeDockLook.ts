// Client side of the home dock look (server: DockHome): the flood light on each plot's name sign
// is turned off in Lite mode (Lite mode drops lights) and back on when Lite ends. Local
// only; the server's lights stay on for other clients.
import { CollectionService } from "@rbxts/services";
import { HOME_LIGHT_TAG } from "shared/fleet/home";
import { isLite, onLiteChanged } from "../settings/lite";

function apply(light: Instance, lite: boolean): void {
	if (light.IsA("Light")) light.Enabled = !lite;
}

export function startHomeDockLook(): void {
	CollectionService.GetInstanceAddedSignal(HOME_LIGHT_TAG).Connect((light) => apply(light, isLite()));
	for (const light of CollectionService.GetTagged(HOME_LIGHT_TAG)) apply(light, isLite());
	onLiteChanged((lite) => {
		for (const light of CollectionService.GetTagged(HOME_LIGHT_TAG)) apply(light, lite);
	});
}
