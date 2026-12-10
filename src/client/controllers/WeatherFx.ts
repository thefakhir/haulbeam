// Weather effects on this client (art bible 5.4; what each weather shows and how much of it, per
// graphics tier, is in shared/weather/weatherFx.ts):
//   meteors   a small pool of glowing heads with trails, each flying a path inside the current
//             view (meteorPath), so they cross the sky the player is looking at
//   motes     a particle box in front of the camera
//   arcs      thin blue beams between points in view, held about 0.6 s and faded out, with a
//             quick screen flash
//   overlay   one ScreenGui under the HUD: the Solar Flare wash (over the whole view) and lens
//             ghosts, a frost or purple glow at the screen edges, a gold glow at the top; the
//             flare also pulses a warm ColorCorrection under the camera (not in Lighting, where
//             ZoneLook owns the grade)
// The rim, fog, grade and bloom tint is ZoneLook's (shared/weather/weatherLook.ts), so it
// survives zone changes. Everything is made when a weather starts and destroyed when it ends:
// no Visible toggling. Built-in materials and particle textures only: no uploaded images.
import { GuiService, Players, RunService, UserInputService, Workspace } from "@rbxts/services";
import type { WeatherId } from "shared/content/generatedWeather";
import { weatherOf } from "shared/weather/schedule";
import { deviceClass } from "shared/fleet/perf";
import { ARC_TIMING, FxTier, OverlayKind, WeatherFxPlan, flarePulse, flareWashKeypoints, fxTier, meteorPath, weatherFxPlan } from "shared/weather/weatherFx";

const FOLDER_NAME = "HaulbeamWeatherFx";
const GUI_NAME = "HaulbeamWeatherWash";
const FLARE_GRADE_NAME = "HaulbeamFlareGrade";
/** A meteor head's size in studs (also its trail's width): about 2% of the view's height at 120 studs. */
const METEOR_HEAD = 4.5;

interface Active {
	readonly stop: () => void;
}

/** An anchored part that nothing touches, hits or collides with, and that casts no shadow. */
function quietPart(name: string, parent: Instance): Part {
	const p = new Instance("Part");
	p.Name = name;
	p.Anchored = true;
	p.CanCollide = false;
	p.CanQuery = false;
	p.CanTouch = false;
	p.CastShadow = false;
	p.Parent = parent;
	return p;
}

function fxFolder(): Folder {
	const f = new Instance("Folder");
	f.Name = FOLDER_NAME;
	f.Parent = Workspace.CurrentCamera ?? Workspace;
	return f;
}

// ---- Meteors -------------------------------------------------------------------------------

function meteors(hex: string, plan: NonNullable<WeatherFxPlan["meteors"]>, parent: Folder): Active {
	const color = Color3.fromHex(hex);
	const hot = color.Lerp(new Color3(1, 1, 1), 0.35);
	interface Meteor {
		head: Part;
		trail: Trail;
		from: Vector3;
		velocity: Vector3;
		age: number;
		seconds: number;
		live: boolean;
	}
	const pool = new Array<Meteor>();
	for (let i = 0; i < plan.maxActive; i++) {
		const head = quietPart("Meteor", parent);
		head.Shape = Enum.PartType.Ball;
		head.Size = new Vector3(METEOR_HEAD, METEOR_HEAD, METEOR_HEAD);
		head.Material = Enum.Material.Neon;
		head.Color = hot;
		head.Transparency = 1;
		const a0 = new Instance("Attachment");
		a0.Position = new Vector3(0, METEOR_HEAD / 2, 0);
		a0.Parent = head;
		const a1 = new Instance("Attachment");
		a1.Position = new Vector3(0, -METEOR_HEAD / 2, 0);
		a1.Parent = head;
		const trail = new Instance("Trail");
		trail.Attachment0 = a0;
		trail.Attachment1 = a1;
		trail.FaceCamera = true;
		trail.LightEmission = 1;
		trail.Lifetime = 0.6;
		trail.MinLength = 0.5;
		trail.Color = new ColorSequence(hot, color);
		trail.Transparency = new NumberSequence([new NumberSequenceKeypoint(0, 0), new NumberSequenceKeypoint(1, 1)]);
		trail.WidthScale = new NumberSequence([new NumberSequenceKeypoint(0, 1), new NumberSequenceKeypoint(1, 0.1)]);
		trail.Enabled = false;
		trail.Parent = head;
		pool.push({ head, trail, from: Vector3.zero, velocity: Vector3.zero, age: 0, seconds: 1, live: false });
	}
	const rng = new Random();
	let nextIn = rng.NextNumber(0, plan.gapMax);
	const launch = (m: Meteor) => {
		const camera = Workspace.CurrentCamera;
		if (!camera) return;
		const vp = camera.ViewportSize;
		const aspect = vp.Y > 0 ? vp.X / vp.Y : 16 / 9;
		const path = meteorPath(rng.NextNumber(), rng.NextNumber(), rng.NextNumber(), rng.NextNumber(), camera.FieldOfView, aspect);
		const cf = camera.CFrame;
		m.from = cf.PointToWorldSpace(new Vector3(path.start.x, path.start.y, path.start.z));
		m.velocity = cf.VectorToWorldSpace(new Vector3(path.velocity.x, path.velocity.y, path.velocity.z));
		m.seconds = path.seconds;
		m.age = 0;
		m.live = true;
		m.head.CFrame = new CFrame(m.from);
		m.trail.Clear();
		m.trail.Enabled = true;
		m.head.Transparency = 0;
	};
	const conn = RunService.RenderStepped.Connect((dt) => {
		nextIn -= dt;
		if (nextIn <= 0) {
			nextIn = rng.NextNumber(plan.gapMin, plan.gapMax);
			const free = pool.find((m) => !m.live);
			if (free) launch(free);
		}
		for (const m of pool) {
			if (!m.live) continue;
			m.age += dt;
			if (m.age >= m.seconds) {
				m.live = false;
				m.trail.Enabled = false;
				m.head.Transparency = 1;
				continue;
			}
			// Fade the head in and out over the first and last tenth of the flight.
			const k = m.age / m.seconds;
			m.head.Transparency = k < 0.1 ? 1 - k / 0.1 : k > 0.9 ? (k - 0.9) / 0.1 : 0;
			m.head.CFrame = new CFrame(m.from.add(m.velocity.mul(m.age)));
		}
	});
	parent.SetAttribute("MeteorPool", plan.maxActive);
	return { stop: () => conn.Disconnect() };
}

// ---- Motes ---------------------------------------------------------------------------------

function motes(hex: string, plan: NonNullable<WeatherFxPlan["motes"]>, parent: Folder): Active {
	const box = quietPart("Motes", parent);
	box.Transparency = 1;
	box.Size = new Vector3(60, 30, 40);
	const e = new Instance("ParticleEmitter");
	e.Color = new ColorSequence(Color3.fromHex(hex));
	e.LightEmission = 0.8;
	e.LightInfluence = 0;
	e.Rate = plan.rate;
	e.Lifetime = new NumberRange(4, 6);
	e.Speed = new NumberRange(plan.speed * 0.5, plan.speed);
	e.SpreadAngle = new Vector2(180, 180);
	e.Acceleration = new Vector3(0, -plan.speed * 0.3, 0);
	e.Size = new NumberSequence(plan.size);
	e.Transparency = new NumberSequence([new NumberSequenceKeypoint(0, 1), new NumberSequenceKeypoint(0.2, 0.1), new NumberSequenceKeypoint(0.8, 0.2), new NumberSequenceKeypoint(1, 1)]);
	e.Shape = Enum.ParticleEmitterShape.Box;
	e.ShapeStyle = Enum.ParticleEmitterShapeStyle.Volume;
	e.Parent = box;
	// The box sits in front of the camera, so the motes fill the view rather than surround it.
	const conn = RunService.RenderStepped.Connect(() => {
		const camera = Workspace.CurrentCamera;
		if (camera) box.CFrame = camera.CFrame.mul(new CFrame(0, 0, -28));
	});
	return { stop: () => conn.Disconnect() };
}

// ---- Arcs ----------------------------------------------------------------------------------

function arcs(hex: string, plan: NonNullable<WeatherFxPlan["arcs"]>, flash: Frame | undefined, flashPeak: number, parent: Folder): Active {
	const color = Color3.fromHex(hex);
	const beams = new Array<{ beam: Beam; a0: Attachment; a1: Attachment }>();
	const holder = quietPart("Arcs", parent);
	holder.Transparency = 1;
	holder.Size = new Vector3(1, 1, 1);
	for (let i = 0; i < plan.perBurst; i++) {
		const a0 = new Instance("Attachment");
		const a1 = new Instance("Attachment");
		a0.Parent = holder;
		a1.Parent = holder;
		const beam = new Instance("Beam");
		beam.Attachment0 = a0;
		beam.Attachment1 = a1;
		beam.Color = new ColorSequence(color.Lerp(new Color3(1, 1, 1), 0.4), color);
		beam.LightEmission = 1;
		beam.LightInfluence = 0;
		beam.FaceCamera = true;
		beam.Width0 = plan.width;
		beam.Width1 = plan.width * 0.6;
		beam.Segments = 12;
		beam.Enabled = false;
		beam.Parent = holder;
		beams.push({ beam, a0, a1 });
	}
	let alive = true;
	const rng = new Random();
	task.spawn(() => {
		while (alive) {
			task.wait(rng.NextNumber(plan.gapMin, plan.gapMax));
			const camera = Workspace.CurrentCamera;
			if (!alive || !camera) continue;
			holder.CFrame = camera.CFrame;
			for (const b of beams) {
				// In view: 30-60 studs ahead, to one side, from the middle of the view up.
				const z = -rng.NextNumber(30, 60);
				const centre = new Vector3(rng.NextNumber(-0.6, 0.6) * -z * 0.6, rng.NextNumber(0, 0.4) * -z * 0.5, z);
				const half = new Vector3(rng.NextNumber(4, 9) * (rng.NextNumber() < 0.5 ? -1 : 1), rng.NextNumber(-3, 3), rng.NextNumber(-2, 2));
				b.a0.Position = centre.sub(half);
				b.a1.Position = centre.add(half);
				b.beam.CurveSize0 = rng.NextNumber(-4, 4);
				b.beam.CurveSize1 = rng.NextNumber(-4, 4);
				b.beam.Enabled = true;
			}
			for (const b of beams) b.beam.Transparency = new NumberSequence(0);
			if (flash) flash.BackgroundTransparency = 1 - flashPeak;
			task.wait(ARC_TIMING.flicker);
			for (const b of beams) {
				b.beam.CurveSize0 = -b.beam.CurveSize0;
				b.beam.CurveSize1 = rng.NextNumber(-4, 4);
			}
			if (flash) flash.BackgroundTransparency = 1 - flashPeak * 0.4;
			task.wait(ARC_TIMING.settle);
			for (const b of beams) b.beam.CurveSize0 = rng.NextNumber(-4, 4);
			if (flash) flash.BackgroundTransparency = 1;
			task.wait(ARC_TIMING.hold);
			// Fade out rather than vanish, so the arc lingers long enough to read.
			const steps = 5;
			for (let i = 1; i <= steps && alive; i++) {
				for (const b of beams) b.beam.Transparency = new NumberSequence(i / (steps + 1));
				task.wait(ARC_TIMING.fade / steps);
			}
			for (const b of beams) b.beam.Enabled = false;
			if (flash) flash.BackgroundTransparency = 1;
		}
	});
	return {
		stop: () => {
			alive = false;
		},
	};
}

// ---- Screen overlays -----------------------------------------------------------------------

function frame(name: string, parent: Instance, color: Color3, transparency: number): Frame {
	const f = new Instance("Frame");
	f.Name = name;
	f.BackgroundColor3 = color;
	f.BackgroundTransparency = transparency;
	f.BorderSizePixel = 0;
	f.Active = false;
	f.Parent = parent;
	return f;
}

function gradient(parent: Instance, rotation: number, points: ReadonlyArray<[number, number]>): UIGradient {
	const g = new Instance("UIGradient");
	g.Rotation = rotation;
	g.Transparency = new NumberSequence(points.map(([t, v]) => new NumberSequenceKeypoint(t, v)));
	g.Parent = parent;
	return g;
}

function disc(name: string, parent: Instance, color: Color3, transparency: number, size: number, x: number, y: number): Frame {
	const f = frame(name, parent, color, transparency);
	f.AnchorPoint = new Vector2(0.5, 0.5);
	f.Size = new UDim2(size, 0, size, 0);
	f.Position = UDim2.fromScale(x, y);
	const ratio = new Instance("UIAspectRatioConstraint");
	ratio.DominantAxis = Enum.DominantAxis.Height;
	ratio.Parent = f;
	const c = new Instance("UICorner");
	c.CornerRadius = new UDim(0.5, 0);
	c.Parent = f;
	return f;
}

/** Edge glow bands at the top and bottom (or only the top), fading toward the middle. */
function edgeBands(gui: ScreenGui, color: Color3, strength: number, bottomToo: boolean): void {
	const top = frame("TopGlow", gui, color, 0);
	top.Size = UDim2.fromScale(1, 0.35);
	gradient(top, 90, [
		[0, 1 - strength],
		[1, 1],
	]);
	if (!bottomToo) return;
	const bottom = frame("BottomGlow", gui, color, 0);
	bottom.Size = UDim2.fromScale(1, 0.3);
	bottom.Position = UDim2.fromScale(0, 0.7);
	gradient(bottom, 270, [
		[0, 1 - strength * 0.8],
		[1, 1],
	]);
}

function overlay(kind: OverlayKind, hex: string, strength: number, gui: ScreenGui): Active {
	const color = Color3.fromHex(hex);
	if (kind === "frost") edgeBands(gui, color, strength, true);
	else if (kind === "vignette") edgeBands(gui, color, strength, true);
	else if (kind === "topGlow") edgeBands(gui, color, strength, false);
	if (kind !== "flare") return { stop: () => undefined };
	// Solar Flare: a warm wash from the upper left (where the key light comes from), a hot core
	// in that corner, and lens ghosts along the diagonal. The wash breathes slowly.
	// The wash keeps a floor across the far corner, so the whole view reads warm (FLARE_WASH).
	const wash = frame("Wash", gui, color, 0);
	wash.Size = UDim2.fromScale(1, 1);
	const washGradient = gradient(wash, 35, flareWashKeypoints(strength));
	const warm = Color3.fromHex("#FFD9A6");
	disc("Glow", gui, color, 1 - strength * 0.55, 0.95, 0.04, 0.02);
	disc("Core", gui, warm, 1 - strength * 1.2, 0.36, 0.04, 0.02);
	disc("Ghost1", gui, warm, 0.8, 0.12, 0.42, 0.4);
	disc("Ghost2", gui, color, 0.84, 0.22, 0.58, 0.56);
	disc("Ghost3", gui, warm, 0.86, 0.07, 0.72, 0.7);
	// A warm grade pulse under the camera (ZoneLook owns the Lighting grade, and finds its
	// ColorCorrection there by class, so this one must not live in Lighting).
	const grade = new Instance("ColorCorrectionEffect");
	grade.Name = FLARE_GRADE_NAME;
	grade.Parent = Workspace.CurrentCamera;
	const white = new Color3(1, 1, 1);
	const started = os.clock();
	const conn = RunService.RenderStepped.Connect(() => {
		const t = os.clock() - started;
		washGradient.Offset = new Vector2(math.sin(t * 0.9) * 0.06, 0);
		const pulse = flarePulse(t);
		grade.TintColor = white.Lerp(color, pulse.tint);
		grade.Brightness = pulse.brightness;
		if (grade.Parent !== Workspace.CurrentCamera) grade.Parent = Workspace.CurrentCamera;
	});
	return {
		stop: () => {
			conn.Disconnect();
			grade.Destroy();
		},
	};
}

// ---- Start and stop ------------------------------------------------------------------------

function savedQuality(): number {
	const [ok, level] = pcall(() => UserSettings().GetService("UserGameSettings").SavedQualityLevel.Value);
	return ok && typeIs(level, "number") ? level : 0;
}

/** Whether this client is a phone (the same rule as the perf report: shared/fleet/perf deviceClass). */
function isPhone(): boolean {
	const size = Workspace.CurrentCamera?.ViewportSize ?? new Vector2(1920, 1080);
	return deviceClass(UserInputService.TouchEnabled, GuiService.IsTenFootInterface(), math.min(size.X, size.Y)) === "phone";
}

/** Starts the effects of one weather at a tier (Clear has none). */
function startFx(weather: WeatherId, tier: FxTier): Active | undefined {
	const hex = weatherOf(weather).colorHex;
	if (hex === undefined) return undefined;
	const plan = weatherFxPlan(weather, tier);
	const parts: Active[] = [];
	const folder = fxFolder();
	folder.SetAttribute("Weather", weather);
	folder.SetAttribute("Tier", tier);
	let gui: ScreenGui | undefined;
	if (plan.overlay || plan.flash !== undefined) {
		gui = new Instance("ScreenGui");
		gui.Name = GUI_NAME;
		gui.IgnoreGuiInset = true;
		gui.ResetOnSpawn = false;
		// Under every HUD (they use 0 and up), over the 3D view.
		gui.DisplayOrder = -1;
	}
	let flash: Frame | undefined;
	if (gui && plan.flash !== undefined) {
		flash = frame("Flash", gui, Color3.fromHex(hex).Lerp(new Color3(1, 1, 1), 0.3), 1);
		flash.Size = UDim2.fromScale(1, 1);
	}
	if (gui && plan.overlay) parts.push(overlay(plan.overlay.kind, hex, plan.overlay.strength, gui));
	if (plan.meteors) parts.push(meteors(hex, plan.meteors, folder));
	if (plan.motes) parts.push(motes(hex, plan.motes, folder));
	if (plan.arcs) parts.push(arcs(hex, plan.arcs, flash, plan.flash ?? 0, folder));
	else if (flash && plan.flash !== undefined) {
		// Lite: no arcs, only the flash now and then.
		let alive = true;
		const f = flash;
		const peak = plan.flash;
		task.spawn(() => {
			const rng = new Random();
			while (alive) {
				task.wait(rng.NextNumber(1.5, 3));
				if (!alive) break;
				f.BackgroundTransparency = 1 - peak;
				task.wait(0.12);
				f.BackgroundTransparency = 1;
			}
		});
		parts.push({ stop: () => (alive = false) });
	}
	if (gui) gui.Parent = Players.LocalPlayer.WaitForChild("PlayerGui");
	return {
		stop: () => {
			for (const p of parts) p.stop();
			folder.Destroy();
			gui?.Destroy();
		},
	};
}

export interface WeatherFx {
	/** Shows the effects of `weather` at the tier for Lite mode and the saved graphics quality. */
	readonly set: (weather: WeatherId, lite: boolean) => void;
}

export function createWeatherFx(): WeatherFx {
	let active: Active | undefined;
	let shown: WeatherId | undefined;
	let shownTier: FxTier | undefined;
	return {
		set: (weather, lite) => {
			const tier = fxTier(lite, savedQuality(), isPhone());
			if (weather === shown && tier === shownTier) return;
			shown = weather;
			shownTier = tier;
			active?.stop();
			active = startFx(weather, tier);
		},
	};
}
