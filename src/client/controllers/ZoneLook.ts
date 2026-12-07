// ZoneLook: applies a zone's look (shared/look/zoneLook.ts) to Lighting, Atmosphere, Bloom,
// ColorCorrection and Sky on this client, and re-applies it when Lite mode changes. The place
// file already carries the Dock Ring values (default.project.json), so this matters for zone
// changes (slice 5) and Lite. Lite also turns Glass art parts into a flat dark colour.
// Client-side only: Lighting changes made here are not seen by other players.
import { Lighting, ReplicatedStorage, Workspace } from "@rbxts/services";
import { ZoneId, zoneLook } from "shared/look/zoneLook";
import { isLite, onLiteChanged } from "client/settings/lite";

const ART_FOLDER = "HaulbeamArt";
const ATTR_GLASS_TRANSPARENCY = "GlassTransparency";

function child<T extends keyof CreatableInstances>(className: T, name: string): CreatableInstances[T] {
	const existing = Lighting.FindFirstChild(name);
	if (existing !== undefined && existing.IsA(className)) return existing;
	const made = new Instance(className);
	made.Name = name;
	made.Parent = Lighting;
	return made;
}

function apply(zone: ZoneId, lite: boolean): void {
	const v = zoneLook(zone, lite);
	const l = v.lighting;
	Lighting.Ambient = Color3.fromHex(l.ambientHex);
	Lighting.OutdoorAmbient = Color3.fromHex(l.outdoorAmbientHex);
	Lighting.ColorShift_Top = Color3.fromHex(l.colorShiftTopHex);
	Lighting.ColorShift_Bottom = Color3.fromHex(l.colorShiftBottomHex);
	Lighting.Brightness = l.brightness;
	Lighting.ClockTime = l.clockTime;
	Lighting.GeographicLatitude = l.geographicLatitude;
	Lighting.EnvironmentDiffuseScale = l.environmentDiffuseScale;
	Lighting.EnvironmentSpecularScale = l.environmentSpecularScale;
	Lighting.GlobalShadows = l.globalShadows;

	const a = Lighting.FindFirstChildWhichIsA("Atmosphere") ?? child("Atmosphere", "Atmosphere");
	a.Color = Color3.fromHex(v.atmosphere.colorHex);
	a.Decay = Color3.fromHex(v.atmosphere.decayHex);
	a.Density = v.atmosphere.density;
	a.Offset = v.atmosphere.offset;
	a.Glare = v.atmosphere.glare;
	a.Haze = v.atmosphere.haze;

	const bloom = Lighting.FindFirstChildWhichIsA("BloomEffect") ?? child("BloomEffect", "Bloom");
	bloom.Enabled = v.bloom.enabled;
	bloom.Intensity = v.bloom.intensity;
	bloom.Size = v.bloom.size;
	bloom.Threshold = v.bloom.threshold;

	const cc = Lighting.FindFirstChildWhichIsA("ColorCorrectionEffect") ?? child("ColorCorrectionEffect", "ColorCorrection");
	cc.Enabled = v.colorCorrection.enabled;
	cc.Brightness = v.colorCorrection.brightness;
	cc.Contrast = v.colorCorrection.contrast;
	cc.Saturation = v.colorCorrection.saturation;
	cc.TintColor = Color3.fromHex(v.colorCorrection.tintHex);

	const sky = Lighting.FindFirstChildWhichIsA("Sky");
	if (sky !== undefined) {
		sky.StarCount = v.sky.starCount;
		sky.CelestialBodiesShown = v.sky.celestialBodiesShown;
	}
	applyGlass(lite, v.liteGlassHex);
}

/** Restyles one Glass art part: flat and opaque in Lite, back to Glass when Lite is off. */
function styleGlass(d: Instance, lite: boolean, liteHex: string): void {
	if (!d.IsA("MeshPart") || d.GetAttribute("Slot") !== "glass") return;
	if (lite) {
		if (d.GetAttribute(ATTR_GLASS_TRANSPARENCY) === undefined) {
			d.SetAttribute(ATTR_GLASS_TRANSPARENCY, d.Transparency);
			d.SetAttribute("GlassColor", d.Color);
		}
		d.Material = Enum.Material.SmoothPlastic;
		d.Color = Color3.fromHex(liteHex);
		d.Transparency = 0;
	} else {
		const t = d.GetAttribute(ATTR_GLASS_TRANSPARENCY);
		const c = d.GetAttribute("GlassColor");
		if (!typeIs(t, "number")) return;
		d.Material = Enum.Material.Glass;
		d.Transparency = t;
		if (typeIs(c, "Color3")) d.Color = c;
	}
}

let liteGlassHex: string | undefined;
let glassWatch: RBXScriptConnection | undefined;

/**
 * Lite: Glass art parts become flat and opaque; back to Glass when Lite is off. While Lite is on,
 * parts added later (looks cloned after the toggle, art streamed in) are restyled as they arrive.
 */
function applyGlass(lite: boolean, liteHex: string): void {
	const roots: Instance[] = [];
	const art = ReplicatedStorage.FindFirstChild(ART_FOLDER);
	if (art !== undefined) roots.push(art);
	roots.push(Workspace);
	for (const root of roots) for (const d of root.GetDescendants()) styleGlass(d, lite, liteHex);
	liteGlassHex = lite ? liteHex : undefined;
	if (lite && glassWatch === undefined) {
		glassWatch = game.DescendantAdded.Connect((d) => {
			if (liteGlassHex === undefined || !(d.IsDescendantOf(Workspace) || d.IsDescendantOf(ReplicatedStorage))) return;
			styleGlass(d, true, liteGlassHex);
		});
	} else if (!lite && glassWatch !== undefined) {
		glassWatch.Disconnect();
		glassWatch = undefined;
	}
}

export function startZoneLook(zone: ZoneId = "dockRing"): void {
	apply(zone, isLite());
	onLiteChanged((lite) => apply(zone, lite));
}
