// The Lite mode flag on this client (plan 1.10: drops Bloom, SunRays, PointLights, particles and
// Glass). Off by default. Slice 1b only reads it (ZoneLook, BeamFx); slice 2 adds the automatic
// switch below 30 FPS and the toggle on the Settings screen, both through setLite.

let lite = false;
const changed = new Instance("BindableEvent");

export function isLite(): boolean {
	return lite;
}

export function setLite(value: boolean): void {
	if (value === lite) return;
	lite = value;
	changed.Fire(value);
}

/** Calls fn with the new value whenever Lite mode changes. */
export function onLiteChanged(fn: (lite: boolean) => void): RBXScriptConnection {
	return changed.Event.Connect(fn);
}
