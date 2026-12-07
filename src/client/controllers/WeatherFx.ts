// Weather effects around the camera (art bible 5.4), local to this client and all off in Lite:
//   Cryo Drift     slow ice motes
//   Ion Storm      a thin blue arc between two points near the camera every 2-4 s
//   Meteor Shower  gold streaks crossing the sky at 30 degrees
//   Solar Flare    an orange wash from one side of the screen
//   Void Eclipse   purple motes (the dim key and purple rim come from the zone look tint)
// The rim and fog tint itself is ZoneLook's (shared/weather/weatherLook.ts), so it survives zone
// changes. Built-in particle textures only: no uploaded images.
import { Players, RunService, Workspace } from "@rbxts/services";
import type { WeatherId } from "shared/content/generatedWeather";
import { weatherOf } from "shared/weather/schedule";

const ANCHOR_NAME = "HaulbeamWeatherFx";
/** Meteor streaks fall from this high above the camera. */
const SKY_HEIGHT = 160;
const STREAK_ANGLE = math.rad(30);

interface Active {
	readonly stop: () => void;
}

function anchorPart(): Part {
	const p = new Instance("Part");
	p.Name = ANCHOR_NAME;
	p.Anchored = true;
	p.CanCollide = false;
	p.CanQuery = false;
	p.CanTouch = false;
	p.CastShadow = false;
	p.Transparency = 1;
	p.Size = new Vector3(80, 1, 80);
	p.Parent = Workspace.CurrentCamera ?? Workspace;
	return p;
}

/** Keeps a part centred on the camera (offset upward by `lift`, turned by `turn`) each frame. */
function follow(part: BasePart, lift: number, turn: CFrame = new CFrame()): RBXScriptConnection {
	return RunService.RenderStepped.Connect(() => {
		const camera = Workspace.CurrentCamera;
		if (camera) part.CFrame = new CFrame(camera.CFrame.Position.add(new Vector3(0, lift, 0))).mul(turn);
	});
}

function motes(hex: string, rate: number, speed: number): Active {
	const part = anchorPart();
	part.Size = new Vector3(70, 30, 70);
	const conn = follow(part, 0);
	const e = new Instance("ParticleEmitter");
	e.Color = new ColorSequence(Color3.fromHex(hex));
	e.LightEmission = 0.7;
	e.Rate = rate;
	e.Lifetime = new NumberRange(6, 9);
	e.Speed = new NumberRange(speed * 0.5, speed);
	e.SpreadAngle = new Vector2(180, 180);
	e.Size = new NumberSequence(0.25);
	e.Transparency = new NumberSequence([new NumberSequenceKeypoint(0, 1), new NumberSequenceKeypoint(0.2, 0.3), new NumberSequenceKeypoint(1, 1)]);
	e.Shape = Enum.ParticleEmitterShape.Box;
	e.ShapeStyle = Enum.ParticleEmitterShapeStyle.Volume;
	e.Parent = part;
	return {
		stop: () => {
			conn.Disconnect();
			part.Destroy();
		},
	};
}

function streaks(hex: string): Active {
	const part = anchorPart();
	part.Size = new Vector3(260, 1, 260);
	// Tilted so the streaks cross the sky at 30 degrees from horizontal.
	const conn = follow(part, SKY_HEIGHT, CFrame.Angles(0, 0, math.pi / 2 - STREAK_ANGLE));
	const e = new Instance("ParticleEmitter");
	e.Color = new ColorSequence(Color3.fromHex(hex));
	e.LightEmission = 1;
	e.Rate = 2;
	e.Lifetime = new NumberRange(1.2, 1.8);
	e.Speed = new NumberRange(160, 220);
	e.SpreadAngle = new Vector2(3, 3);
	e.Orientation = Enum.ParticleOrientation.VelocityParallel;
	e.Size = new NumberSequence(0.6);
	// Stretched along the velocity: a streak, not a dot.
	e.Squash = new NumberSequence(-2.5);
	e.Shape = Enum.ParticleEmitterShape.Box;
	e.ShapeStyle = Enum.ParticleEmitterShapeStyle.Surface;
	e.EmissionDirection = Enum.NormalId.Bottom;
	e.Parent = part;
	return {
		stop: () => {
			conn.Disconnect();
			part.Destroy();
		},
	};
}

function arcs(hex: string): Active {
	const part = anchorPart();
	part.Size = new Vector3(1, 1, 1);
	const conn = follow(part, 6);
	const a0 = new Instance("Attachment");
	const a1 = new Instance("Attachment");
	a0.Parent = part;
	a1.Parent = part;
	const beam = new Instance("Beam");
	beam.Attachment0 = a0;
	beam.Attachment1 = a1;
	beam.Color = new ColorSequence(Color3.fromHex(hex));
	beam.LightEmission = 1;
	beam.Width0 = 0.15;
	beam.Width1 = 0.15;
	beam.Segments = 10;
	beam.Enabled = false;
	beam.Parent = part;
	let alive = true;
	const rng = new Random();
	task.spawn(() => {
		while (alive) {
			task.wait(rng.NextNumber(2, 4));
			if (!alive) break;
			const angle = rng.NextNumber(0, math.pi * 2);
			const r = rng.NextNumber(20, 40);
			const center = new Vector3(math.cos(angle) * r, rng.NextNumber(-4, 8), math.sin(angle) * r);
			a0.Position = center.add(new Vector3(rng.NextNumber(-6, 6), rng.NextNumber(-2, 2), rng.NextNumber(-6, 6)));
			a1.Position = center.add(new Vector3(rng.NextNumber(-6, 6), rng.NextNumber(-2, 2), rng.NextNumber(-6, 6)));
			beam.CurveSize0 = rng.NextNumber(-3, 3);
			beam.CurveSize1 = rng.NextNumber(-3, 3);
			beam.Enabled = true;
			task.wait(0.18);
			beam.Enabled = false;
		}
	});
	return {
		stop: () => {
			alive = false;
			conn.Disconnect();
			part.Destroy();
		},
	};
}

function wash(hex: string): Active {
	const gui = new Instance("ScreenGui");
	gui.Name = "HaulbeamWeatherWash";
	gui.IgnoreGuiInset = true;
	gui.ResetOnSpawn = false;
	gui.DisplayOrder = -1;
	const f = new Instance("Frame");
	f.Size = UDim2.fromScale(1, 1);
	f.BackgroundColor3 = Color3.fromHex(hex);
	f.BorderSizePixel = 0;
	f.Active = false;
	const g = new Instance("UIGradient");
	// Strongest at the left edge, gone by 45% across.
	g.Transparency = new NumberSequence([
		new NumberSequenceKeypoint(0, 0.72),
		new NumberSequenceKeypoint(0.45, 1),
		new NumberSequenceKeypoint(1, 1),
	]);
	g.Parent = f;
	f.Parent = gui;
	gui.Parent = Players.LocalPlayer.WaitForChild("PlayerGui");
	return { stop: () => gui.Destroy() };
}

/** Starts the effects of one weather (Clear has none). */
function startFx(weather: WeatherId): Active | undefined {
	const hex = weatherOf(weather).colorHex;
	if (hex === undefined) return undefined;
	if (weather === "cryo_drift") return motes(hex, 8, 1);
	if (weather === "ion_storm") return arcs(hex);
	if (weather === "meteor_shower") return streaks(hex);
	if (weather === "solar_flare") return wash(hex);
	if (weather === "void_eclipse") return motes(hex, 5, 0.5);
	return undefined;
}

export interface WeatherFx {
	/** Shows the effects of `weather`, or none in Lite mode. */
	readonly set: (weather: WeatherId, lite: boolean) => void;
}

export function createWeatherFx(): WeatherFx {
	let active: Active | undefined;
	let shown: WeatherId | undefined;
	let shownLite = false;
	return {
		set: (weather, lite) => {
			if (weather === shown && lite === shownLite) return;
			shown = weather;
			shownLite = lite;
			active?.stop();
			active = lite ? undefined : startFx(weather);
		},
	};
}
