// SpaceBackdrop: the far backdrop beyond the painted sky, on this client only (the values and
// maths are in shared/look/backdrop.ts):
//   - a black hole far up and to the right of the wreck side: a disk sprite on a tilted plane
//     that turns slowly, and a camera-facing core (shadow, photon ring, glow) behind it. It is
//     anchored to the camera, so it sits "at infinity" like the sky;
//   - streaking stars now and then, from a small pool, never more than the cap at once;
//   - slow far debris (the zones' own station chunks and asteroids, cloned from the art
//     templates) beyond the zone boxes, tumbling and bobbing.
// Every part here is anchored, never collides, is never hit by a raycast (CanQuery off) and casts
// no shadow. The GUIs ignore scene light, below the Bloom threshold, so the beam, wrecks and bays
// stay the brightest things. Lite mode hides all of it: the sky faces alone.
// The folder carries attributes the play test reads: Streaks (active now), StreakCap, Debris.
import { Players, ReplicatedStorage, RunService, Workspace } from "@rbxts/services";
import { imageUri } from "shared/art/loadPlan";
import { ART_IMAGES } from "shared/generated/art";
import {
	BLACK_HOLE_DISTANCE,
	BackdropLook,
	DebrisBand,
	Dir,
	STREAK_DISTANCE,
	StreakPath,
	backdropLook,
	blendDir,
	canStartStreak,
	debrisSpots,
	diskAngle,
	nextStreakGap,
	skyDirection,
	streakAlpha,
	streakPath,
	studsForAngle,
} from "shared/look/backdrop";
import type { ZoneId } from "shared/look/zoneLook";
import { ZONE_ATTR, lookForZoneAttribute } from "shared/zones/contract";
import { isLite, onLiteChanged } from "client/settings/lite";

const FOLDER = "SpaceBackdrop";
const ART_FOLDER = "HaulbeamArt";
/** Pool size for streaks; the per-zone cap (StreakLook.maxActive) is at most this. */
const STREAK_POOL = 3;
/** Debris refresh rate: far, slow pieces do not need every frame. */
const DEBRIS_HZ = 15;

const BANDS: ReadonlyArray<DebrisBand> = [
	{ zone: "dockRing", keys: ["env_station_chunk_a", "env_asteroid_dock", "env_station_chunk_b"], zMin: -200, zMax: 200 },
	{ zone: "iceBelt", keys: ["env_asteroid_ice", "env_ice_floe"], zMin: 240, zMax: 640 },
	{ zone: "rustMoon", keys: ["env_asteroid_rust", "env_station_chunk_b"], zMin: 680, zMax: 1080 },
];
const DEBRIS_PER_BAND = 6;

function v3(d: Dir): Vector3 {
	return new Vector3(d.x, d.y, d.z);
}

/** An anchored, invisible carrier part that nothing can touch, hit or collide with. */
function carrier(name: string, size: Vector3, parent: Instance): Part {
	const p = new Instance("Part");
	p.Name = name;
	p.Size = size;
	p.Transparency = 1;
	p.Anchored = true;
	p.CanCollide = false;
	p.CanQuery = false;
	p.CanTouch = false;
	p.CastShadow = false;
	p.Parent = parent;
	return p;
}

function quiet(model: Model): void {
	for (const d of model.GetDescendants()) {
		if (!d.IsA("BasePart")) continue;
		d.Anchored = true;
		d.CanCollide = false;
		d.CanQuery = false;
		d.CanTouch = false;
		d.CastShadow = false;
	}
}

interface BlackHole {
	readonly disk: Part;
	readonly diskImage: ImageLabel;
	readonly core: Part;
	readonly coreGui: BillboardGui;
	readonly coreImage: ImageLabel;
	readonly offset: Vector3;
	readonly orient: CFrame;
	readonly spin: number;
}

function makeBlackHole(look: NonNullable<BackdropLook["blackHole"]>, parent: Instance): BlackHole | undefined {
	const diskUri = imageUri(ART_IMAGES.backdrop_bh_disk.assetId);
	const coreUri = imageUri(ART_IMAGES.backdrop_bh_core.assetId);
	if (diskUri === "" || coreUri === "") return undefined;
	const dir = v3(skyDirection(look.azDeg, look.elDeg));
	const size = studsForAngle(look.sizeDeg, BLACK_HOLE_DISTANCE);

	// The disk plane faces up from the view line, then leans toward the viewer by the tilt.
	const orient = CFrame.lookAt(new Vector3(), dir)
		.mul(CFrame.Angles(0, 0, math.rad(look.rollDeg)))
		.mul(CFrame.Angles(math.rad(look.tiltDeg), 0, 0));
	const disk = carrier("BlackHoleDisk", new Vector3(size, 0.2, size), parent);
	const surface = new Instance("SurfaceGui");
	surface.Face = Enum.NormalId.Top;
	surface.SizingMode = Enum.SurfaceGuiSizingMode.FixedSize;
	surface.CanvasSize = new Vector2(512, 512);
	surface.LightInfluence = 0;
	surface.Brightness = 1;
	surface.MaxDistance = 100000;
	surface.Parent = disk;
	const diskImage = new Instance("ImageLabel");
	diskImage.Size = UDim2.fromScale(1, 1);
	diskImage.BackgroundTransparency = 1;
	diskImage.Image = diskUri;
	diskImage.ImageColor3 = Color3.fromHex(look.tintHex);
	diskImage.ImageTransparency = 0.1;
	diskImage.Parent = surface;

	// The core faces the camera and sits a little behind the disk centre, so the near half of
	// the disk crosses in front of the shadow and the far half goes behind it.
	const core = carrier("BlackHoleCore", new Vector3(1, 1, 1), parent);
	const coreGui = new Instance("BillboardGui");
	const coreSize = size * 0.93;
	coreGui.Size = UDim2.fromScale(coreSize, coreSize);
	coreGui.LightInfluence = 0;
	coreGui.Brightness = 1;
	coreGui.MaxDistance = math.huge;
	coreGui.Adornee = core;
	coreGui.Parent = core;
	const coreImage = new Instance("ImageLabel");
	coreImage.Size = UDim2.fromScale(1, 1);
	coreImage.BackgroundTransparency = 1;
	coreImage.Image = coreUri;
	coreImage.ImageColor3 = Color3.fromHex(look.tintHex);
	coreImage.Parent = coreGui;

	return {
		disk,
		diskImage,
		core,
		coreGui,
		coreImage,
		offset: dir.mul(BLACK_HOLE_DISTANCE),
		orient,
		spin: look.spinDegPerSec,
	};
}

interface Streak {
	readonly part: Part;
	readonly gui: BillboardGui;
	readonly line: Frame;
	path?: StreakPath;
	t0: number;
}

function makeStreak(parent: Instance, index: number): Streak {
	const part = carrier(`Streak${index}`, new Vector3(0.2, 0.2, 0.2), parent);
	const gui = new Instance("BillboardGui");
	gui.LightInfluence = 0;
	gui.Brightness = 1;
	gui.MaxDistance = math.huge;
	gui.Adornee = part;
	gui.Enabled = false;
	gui.Parent = part;
	const line = new Instance("Frame");
	line.AnchorPoint = new Vector2(0.5, 0.5);
	line.Position = UDim2.fromScale(0.5, 0.5);
	line.Size = new UDim2(1, 0, 0, 3);
	line.BorderSizePixel = 0;
	line.BackgroundColor3 = Color3.fromHex("#EAF2FF");
	line.Parent = gui;
	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(1, 0);
	corner.Parent = line;
	// Bright head on the right (+x), fading to nothing at the tail.
	const fade = new Instance("UIGradient");
	fade.Transparency = new NumberSequence([
		new NumberSequenceKeypoint(0, 1),
		new NumberSequenceKeypoint(0.75, 0.45),
		new NumberSequenceKeypoint(1, 0),
	]);
	fade.Parent = line;
	return { part, gui, line, t0: 0 };
}

export function startSpaceBackdrop(initial: ZoneId = "dockRing"): void {
	const folder = new Instance("Folder");
	folder.Name = FOLDER;
	folder.Parent = Workspace;
	folder.SetAttribute("Streaks", 0);
	folder.SetAttribute("StreakCap", 0);
	folder.SetAttribute("Debris", 0);

	let zone = initial;
	let lite = isLite();
	let look = backdropLook(zone, lite);
	let hole: BlackHole | undefined;
	const streaks = new Array<Streak>();
	for (let i = 0; i < STREAK_POOL; i++) streaks.push(makeStreak(folder, i));
	const rand = new Random();
	let nextStreakAt = os.clock() + 3;

	const debrisFolder = new Instance("Folder");
	debrisFolder.Name = "Debris";
	debrisFolder.Parent = folder;
	const debris = new Array<{ model: Model; base: CFrame; spin: number; bob: number; phase: number }>();

	const applyLook = () => {
		look = backdropLook(zone, lite);
		const bh = look.blackHole;
		if (bh === undefined) {
			hole?.disk.Destroy();
			hole?.core.Destroy();
			hole = undefined;
		} else if (hole === undefined) {
			hole = makeBlackHole(bh, folder);
		} else {
			hole.diskImage.ImageColor3 = Color3.fromHex(bh.tintHex);
			hole.coreImage.ImageColor3 = Color3.fromHex(bh.tintHex);
		}
		for (const s of streaks) {
			if (look.streaks !== undefined) s.line.BackgroundColor3 = Color3.fromHex(look.streaks.colourHex);
			if (look.streaks === undefined) {
				s.path = undefined;
				s.gui.Enabled = false;
			}
		}
		folder.SetAttribute("StreakCap", look.streaks?.maxActive ?? 0);
		debrisFolder.Parent = lite ? undefined : folder;
		folder.SetAttribute("Debris", lite ? 0 : debris.size());
	};

	// Debris: cloned from the art templates once they replicate; missing templates are skipped.
	task.spawn(() => {
		const art = ReplicatedStorage.WaitForChild(ART_FOLDER, 60);
		if (art === undefined) return;
		for (const spot of debrisSpots(BANDS, DEBRIS_PER_BAND, 7177)) {
			const template = art.WaitForChild(spot.key, 20);
			if (template === undefined || !template.IsA("Model")) continue;
			const model = template.Clone();
			model.Name = `Debris_${spot.zone}_${spot.key}`;
			quiet(model);
			model.ScaleTo(spot.scale);
			const base = new CFrame(spot.x, spot.y, spot.z).mul(CFrame.Angles(spot.phase, spot.phase * 2, 0));
			model.PivotTo(base);
			model.Parent = debrisFolder;
			debris.push({ model, base, spin: spot.spinDegPerSec, bob: spot.bob, phase: spot.phase });
		}
		folder.SetAttribute("Debris", lite ? 0 : debris.size());
	});

	applyLook();
	onLiteChanged((value) => {
		lite = value;
		applyLook();
	});
	const player = Players.LocalPlayer;
	const onZone = () => {
		const nextLook = lookForZoneAttribute(player.GetAttribute(ZONE_ATTR.current));
		if (nextLook === undefined || nextLook === zone) return;
		zone = nextLook;
		applyLook();
	};
	player.GetAttributeChangedSignal(ZONE_ATTR.current).Connect(onZone);
	onZone();

	let debrisAcc = 0;
	const start = os.clock();
	RunService.RenderStepped.Connect((dt) => {
		const camera = Workspace.CurrentCamera;
		if (camera === undefined) return;
		const eye = camera.CFrame.Position;
		const now = os.clock();

		if (hole !== undefined) {
			const centre = eye.add(hole.offset);
			hole.disk.CFrame = new CFrame(centre).mul(hole.orient);
			hole.core.CFrame = new CFrame(centre.add(hole.offset.Unit.mul(hole.disk.Size.X * 0.06)));
			hole.diskImage.Rotation = diskAngle(now - start, hole.spin);
		}

		let active = 0;
		for (const s of streaks) {
			const path = s.path;
			if (path === undefined) continue;
			const t = (now - s.t0) / path.durationSec;
			if (t >= 1) {
				s.path = undefined;
				s.gui.Enabled = false;
				continue;
			}
			active += 1;
			const dir = v3(blendDir(path.from, path.to, t));
			const ahead = v3(blendDir(path.from, path.to, math.min(t + 0.05, 1)));
			const at = eye.add(dir.mul(STREAK_DISTANCE));
			s.part.CFrame = new CFrame(at);
			const [a] = camera.WorldToViewportPoint(at);
			const [b] = camera.WorldToViewportPoint(eye.add(ahead.mul(STREAK_DISTANCE)));
			s.line.Rotation = math.deg(math.atan2(b.Y - a.Y, b.X - a.X));
			s.line.BackgroundTransparency = 1 - streakAlpha(t);
			s.gui.Size = UDim2.fromScale(path.lengthStuds, path.lengthStuds);
		}
		const sl = look.streaks;
		if (sl !== undefined && now >= nextStreakAt) {
			nextStreakAt = now + nextStreakGap(rand.NextNumber(), sl);
			if (canStartStreak(active, sl)) {
				const free = streaks.find((s) => s.path === undefined);
				if (free !== undefined) {
					free.path = streakPath(rand.NextNumber(), rand.NextNumber(), rand.NextNumber(), rand.NextNumber());
					free.t0 = now;
					free.gui.Enabled = true;
					active += 1;
				}
			}
		}
		if (folder.GetAttribute("Streaks") !== active) folder.SetAttribute("Streaks", active);

		debrisAcc += dt;
		if (!lite && debrisAcc >= 1 / DEBRIS_HZ) {
			debrisAcc = 0;
			const t = now - start;
			for (const d of debris) {
				const bobY = math.sin(t * 0.25 + d.phase) * d.bob;
				d.model.PivotTo(
					d.base.add(new Vector3(0, bobY, 0)).mul(CFrame.Angles(0, math.rad(t * d.spin), math.rad(t * d.spin * 0.4))),
				);
			}
		}
	});
}
