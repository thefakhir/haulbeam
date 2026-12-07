// Wires the slice-6 client: the weather bar (now + the next three), the weather tint on the zone
// look, and the weather effects around the camera. All from the shared UTC schedule and
// Workspace:GetServerTimeNow(), so every client shows the same weather as every server; nothing
// here waits on a remote. The bar shows only after the server sets Ready.
import { Players, Workspace } from "@rbxts/services";
import { ATTR_READY } from "shared/tow/contract";
import { weatherBarView } from "shared/weather/bar";
import { activeWeatherAt } from "shared/weather/schedule";
import { isLite, onLiteChanged } from "./settings/lite";
import { createWeatherFx } from "./controllers/WeatherFx";
import { setWeather } from "./controllers/ZoneLook";
import { createWeatherBar } from "./ui/WeatherBar";

const REFRESH_SECONDS = 0.5;

export function startWeatherClient(): void {
	const player = Players.LocalPlayer;
	task.spawn(() => {
		while (player.GetAttribute(ATTR_READY) !== true) player.GetAttributeChangedSignal(ATTR_READY).Wait();
		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamWeatherHud";
		gui.ResetOnSpawn = false;
		gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
		gui.Parent = player.WaitForChild("PlayerGui");
		const bar = createWeatherBar(gui);
		const fx = createWeatherFx();
		const refresh = () => {
			const t = Workspace.GetServerTimeNow();
			const weather = activeWeatherAt(t);
			bar.update(weatherBarView(t));
			setWeather(weather);
			fx.set(weather, isLite());
		};
		onLiteChanged(() => refresh());
		for (;;) {
			const [ok, err] = pcall(refresh);
			if (!ok) warn(`[Haulbeam] weather refresh failed: ${tostring(err)}`);
			task.wait(REFRESH_SECONDS);
		}
	});
}
