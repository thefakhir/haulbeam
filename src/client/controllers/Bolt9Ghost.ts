// BOLT-9 beside the runner (slice 15): the ghost rival drawn for this runner only, walking the
// stored route of every room on the same clock as the run (shared/daily/bolt9 boltTimeline).
// He stops, turns to face his next cell, then steps; the gait is driven through Motor6D
// Transform (legs swing, body bobs and leans), so he moves cell to cell like a machine.
//
// Look: the uploaded bolt9 mesh (Quaternius CC0, restyled to the bible: race orange, navy, gold
// eyes) as one rigid body on a Motor6D, plus a race-orange Glow ring. Without the mesh (not
// uploaded yet, still in moderation, or Lite mode) he is built from rigid primitive pieces: a
// barrel torso, a head with gold eyes and a crooked antenna, and two legs on Motor6D hips. Lite
// drops the light and the glow ring. He never collides, casts no shadow and is not queryable.
import { ReplicatedStorage, RunService, Workspace } from "@rbxts/services";
import { CourseSpec } from "@haulbeam/seeded-chunk-grid";
import { BoltTimeline, boltAt, boltTimeline } from "shared/daily/bolt9";
import { cellCentre } from "shared/daily/contract";
import { isLite } from "client/settings/lite";

const ART_FOLDER = "HaulbeamArt";
const RACE_ORANGE = Color3.fromHex("#FF6B2C");
const NAVY = Color3.fromHex("#1F2A5C");
const GOLD = Color3.fromHex("#FFD23D");
/** Height of his feet above the course floor, and how far to the side of his route cell he walks. */
const FOOT_Y = 0;
/** Studs he bobs while stepping, and how far his legs swing (radians). */
const BOB = 0.25;
const SWING = 0.55;
/** Seconds a quarter turn takes when he stops to face a new direction. */
const TURN_SECONDS = 0.18;

export interface Bolt9Ghost {
	/** Starts him on a course, on the run's clock (server time the run started). */
	begin(spec: CourseSpec, slot: number, startedAt: number): void;
	/** The world position of his head (speech bubbles), or undefined when he is not shown. */
	head(): BasePart | undefined;
	timeline(): BoltTimeline | undefined;
	clear(): void;
}

interface Rig {
	readonly model: Model;
	readonly root: Part;
	/** Body joint: bob and lean. */
	readonly body: Motor6D;
	readonly legs: ReadonlyArray<Motor6D>;
	readonly head: BasePart;
}

function piece(model: Model, name: string, size: Vector3, color: Color3, shape?: Enum.PartType): Part {
	const p = new Instance("Part");
	p.Name = name;
	p.Size = size;
	p.Color = color;
	if (shape !== undefined) p.Shape = shape;
	p.Material = Enum.Material.SmoothPlastic;
	p.TopSurface = Enum.SurfaceType.Smooth;
	p.BottomSurface = Enum.SurfaceType.Smooth;
	p.Anchored = false;
	p.CanCollide = false;
	p.CanQuery = false;
	p.CanTouch = false;
	p.CastShadow = false;
	p.Massless = true;
	p.Parent = model;
	return p;
}

function motor(name: string, part0: BasePart, part1: BasePart, c0: CFrame, c1: CFrame): Motor6D {
	const m = new Instance("Motor6D");
	m.Name = name;
	m.Part0 = part0;
	m.Part1 = part1;
	m.C0 = c0;
	m.C1 = c1;
	m.Parent = part0;
	return m;
}

function weld(a: BasePart, b: BasePart): void {
	const w = new Instance("WeldConstraint");
	w.Part0 = a;
	w.Part1 = b;
	w.Parent = a;
}

/** The anchored, invisible root he is driven by: his feet, centred on the route cell. */
function makeRoot(model: Model): Part {
	const root = piece(model, "Root", new Vector3(1, 0.2, 1), NAVY);
	root.Anchored = true;
	root.Transparency = 1;
	model.PrimaryPart = root;
	return root;
}

/** The rigid primitive BOLT-9 (bible: barrel torso, short legs, chin up, crooked antenna). */
function primitiveRig(lite: boolean): Rig {
	const model = new Instance("Model");
	model.Name = "Bolt9";
	const root = makeRoot(model);
	const torso = piece(model, "Torso", new Vector3(2.6, 2.4, 2.4), RACE_ORANGE, Enum.PartType.Cylinder);
	const body = motor("Body", root, torso, new CFrame(0, 2.6, 0).mul(CFrame.Angles(0, 0, math.pi / 2)), new CFrame());
	const head = piece(model, "Head", new Vector3(1.8, 1.2, 1.6), NAVY);
	head.CFrame = torso.CFrame.mul(CFrame.Angles(0, 0, -math.pi / 2)).mul(new CFrame(0, 1.8, 0));
	weld(torso, head);
	const eyes = piece(model, "Eyes", new Vector3(1.2, 0.25, 0.1), GOLD);
	eyes.Material = Enum.Material.Neon;
	eyes.CFrame = head.CFrame.mul(new CFrame(0, 0.05, -0.82));
	weld(head, eyes);
	const antenna = piece(model, "Antenna", new Vector3(0.15, 1, 0.15), GOLD);
	antenna.CFrame = head.CFrame.mul(new CFrame(0.5, 0.9, 0)).mul(CFrame.Angles(0, 0, -0.35));
	weld(head, antenna);
	const legs = new Array<Motor6D>();
	for (const side of [-1, 1]) {
		const leg = piece(model, side < 0 ? "LegLeft" : "LegRight", new Vector3(0.7, 1.4, 0.7), NAVY);
		legs.push(motor(side < 0 ? "HipLeft" : "HipRight", root, leg, new CFrame(side * 0.7, 1.4, 0), new CFrame(0, 0.7, 0)));
	}
	if (!lite) {
		const ring = piece(model, "GlowRing", new Vector3(0.3, 2.8, 2.8), RACE_ORANGE, Enum.PartType.Cylinder);
		ring.Material = Enum.Material.Neon;
		ring.CFrame = torso.CFrame.mul(new CFrame(0.4, 0, 0));
		weld(torso, ring);
	}
	return { model, root, body, legs, head };
}

/** The uploaded mesh as one rigid body on the body joint, or undefined without a usable mesh. */
function meshRig(): Rig | undefined {
	const t = ReplicatedStorage.FindFirstChild(ART_FOLDER)?.FindFirstChild("bolt9");
	if (t === undefined || !t.IsA("Model") || t.GetAttribute("Fallback") === true) return undefined;
	const mesh = t.Clone();
	const parts = new Array<BasePart>();
	for (const d of mesh.GetDescendants()) if (d.IsA("BasePart")) parts.push(d);
	if (parts.size() === 0) {
		mesh.Destroy();
		return undefined;
	}
	const model = new Instance("Model");
	model.Name = "Bolt9";
	const root = makeRoot(model);
	const [cf, size] = mesh.GetBoundingBox();
	// A carrier part at the mesh's base centre; every mesh part is welded to it.
	const carrier = piece(model, "Body", new Vector3(1, 1, 1), RACE_ORANGE);
	carrier.Transparency = 1;
	carrier.CFrame = cf.mul(new CFrame(0, -size.Y / 2, 0));
	for (const p of parts) {
		p.Anchored = false;
		p.CanCollide = false;
		p.CanQuery = false;
		p.CanTouch = false;
		p.CastShadow = false;
		p.Massless = true;
		weld(carrier, p);
	}
	mesh.Parent = model;
	const body = motor("Body", root, carrier, new CFrame(), new CFrame());
	// The glow ring: race-orange Glow around his waist.
	const ring = piece(model, "GlowRing", new Vector3(0.25, size.X * 0.9, size.X * 0.9), RACE_ORANGE, Enum.PartType.Cylinder);
	ring.Material = Enum.Material.Neon;
	ring.CFrame = carrier.CFrame.mul(new CFrame(0, size.Y * 0.35, 0)).mul(CFrame.Angles(0, 0, math.pi / 2));
	weld(carrier, ring);
	const head = piece(model, "HeadMark", new Vector3(0.2, 0.2, 0.2), RACE_ORANGE);
	head.Transparency = 1;
	head.CFrame = carrier.CFrame.mul(new CFrame(0, size.Y, 0));
	weld(carrier, head);
	return { model, root, body, legs: [], head };
}

function facingOf(dx: number, dy: number): number {
	// Course +y is world -Z.
	if (dx === 0 && dy === 0) return 0;
	return math.atan2(-dx, dy);
}

export function createBolt9Ghost(): Bolt9Ghost {
	let rig: Rig | undefined;
	let tl: BoltTimeline | undefined;
	let conn: RBXScriptConnection | undefined;
	let slot = 0;
	let started = 0;
	let yaw = 0;
	let turnFrom = 0;
	let turnTo = 0;
	let turnAt = 0;

	function clear() {
		conn?.Disconnect();
		conn = undefined;
		rig?.model.Destroy();
		rig = undefined;
		tl = undefined;
	}

	function frame() {
		if (!rig || !tl) return;
		const t = Workspace.GetServerTimeNow() - started;
		const at = boltAt(tl, t);
		const a = cellCentre(slot, at.from.x, at.from.y);
		const b = cellCentre(slot, at.to.x, at.to.y);
		const x = a.x + (b.x - a.x) * at.alpha;
		const z = a.z + (b.z - a.z) * at.alpha;
		// Face the next cell he will step to (stop, turn, then step).
		const ahead = tl.points[math.min(at.index + 1, tl.points.size() - 1)];
		const want = ahead.x !== at.from.x || ahead.y !== at.from.y ? facingOf(ahead.x - at.from.x, ahead.y - at.from.y) : turnTo;
		if (want !== turnTo) {
			turnFrom = yaw;
			turnTo = want;
			turnAt = t;
		}
		const k = math.clamp((t - turnAt) / TURN_SECONDS, 0, 1);
		let d = turnTo - turnFrom;
		while (d > math.pi) d -= 2 * math.pi;
		while (d < -math.pi) d += 2 * math.pi;
		yaw = turnFrom + d * k;
		rig.root.CFrame = new CFrame(x, a.y + FOOT_Y, z).mul(CFrame.Angles(0, yaw, 0));
		// Gait: during a step the legs swing and the body bobs and leans; standing, all rest.
		const stepping = at.alpha > 0 && at.alpha < 1;
		const phase = stepping ? math.sin(at.alpha * math.pi) : 0;
		rig.body.Transform = new CFrame(0, BOB * phase, 0).mul(CFrame.Angles(-0.12 * phase, 0, 0));
		rig.legs.forEach((leg, i) => {
			const sign = i === 0 ? 1 : -1;
			leg.Transform = CFrame.Angles(sign * SWING * math.sin(at.alpha * math.pi * 2) * (stepping ? 1 : 0), 0, 0);
		});
	}

	return {
		begin(spec, courseSlot, startedAt) {
			clear();
			slot = courseSlot;
			started = startedAt;
			tl = boltTimeline(spec);
			const lite = isLite();
			rig = (!lite ? meshRig() : undefined) ?? primitiveRig(lite);
			if (!lite) {
				const light = new Instance("PointLight");
				light.Color = RACE_ORANGE;
				light.Range = 8;
				light.Brightness = 1.2;
				light.Parent = rig.head;
			}
			const first = tl.points[0];
			const c = cellCentre(slot, first.x, first.y);
			rig.root.CFrame = new CFrame(c.x, c.y + FOOT_Y, c.z);
			yaw = 0;
			turnFrom = 0;
			turnTo = 0;
			turnAt = 0;
			rig.model.Parent = Workspace;
			conn = RunService.RenderStepped.Connect(frame);
		},
		head() {
			return rig?.head;
		},
		timeline() {
			return tl;
		},
		clear() {
			clear();
		},
	};
}
