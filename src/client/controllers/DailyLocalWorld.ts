// The runner's own Daily Derelict pieces, drawn on this client only: crates and batteries, gate
// doors, bridges, the invisible barrier over every unbridged gap, and laser beams. Nobody else
// sees them, so nobody can take your crate, wall you in or bridge a gap for you. The server owns
// the state (shared/daily/run); every "state" snapshot redraws the current room. Lasers animate
// from the room's start time on the shared server clock, the same timing the server checks.
// Lite mode (Settings): gates and lasers use plain materials (no ForceField or Neon), towables are
// primitive boxes, the rooms ahead show no towables, and the shared ribcage is hidden locally.
// The visibility pass: while a run is on, this client lifts the light (ZoneLook setInterior),
// draws a lit strip along the top of every wall (the maze reads at a glance from the camera
// above) and hangs one light over the current room. Lite keeps the lift and drops the strips
// and the light, also when Lite switches on (or off) in the middle of a run. Each room has its
// own accent colour: its wall strips glow in it, its light leans toward it, and (in Lite too:
// plain painted parts, no Neon) its wall tops are tinted toward it and a band of it runs round its
// walls under the top. The strip, accent and light maths are in shared/daily/lighting.ts. The art crate's body is painted the cargo tan
// (DERELICT_PAINT): its near-white paint clipped to white on the lit top.
// A resting towable gets an invisible cell-sized collider, so the character is stopped where the
// rules stop it (a held one collides with nothing).
import { Players, ReplicatedStorage, RunService, Workspace } from "@rbxts/services";
import { Board, COURSE_WIDTH, CourseSpec, HELD, RuleOptions, STEP_SECONDS, channelOpen, chunkGrid, laserOn, makeBoard } from "@haulbeam/seeded-chunk-grid";
import { BARRIER_HEIGHT, RunSnapshot, WALL_HEIGHT, cellCentre } from "shared/daily/contract";
import { courseGrid, staticBlocks } from "shared/daily/layout";
import {
	DERELICT_PAINT,
	ROOM_LIGHT,
	ROOM_LIGHT_TINT,
	WALL_BAND,
	WALL_STRIP,
	accentForRoom,
	mixHex,
	roomLightAt,
	wallRunsByRoom,
	wallStrip,
} from "shared/daily/lighting";
import { isLite, onLiteChanged } from "client/settings/lite";
import { setInterior } from "./ZoneLook";

const ART_FOLDER = "HaulbeamArt";
const COLORS = {
	gate: Color3.fromHex("#3FF0FF"),
	laser: Color3.fromHex("#FF4A5C"),
	bridge: Color3.fromHex("#9FB4C8"),
	crate: Color3.fromHex(DERELICT_PAINT.crateHex),
	battery: Color3.fromHex("#7DFF6A"),
};
const RULES: RuleOptions = { laserMargin: false };

export interface DailyLocalWorld {
	/** Draws a new course (on "start"). */
	readonly load: (spec: CourseSpec, slot: number) => void;
	/** Redraws the current room from the server's snapshot. */
	readonly apply: (snapshot: RunSnapshot) => void;
	/** Removes everything (on "ended"). */
	readonly clear: () => void;
	/** The board and local objects of the current room, for DailyInput's grab and place picks. */
	readonly current: () => { board: Board; objects: ReadonlyArray<number>; x0: number; y0: number; w: number } | undefined;
}

function part(name: string, size: Vector3, at: Vector3, color: Color3, parent: Instance): Part {
	const p = new Instance("Part");
	p.Name = name;
	p.Anchored = true;
	p.Size = size;
	p.Position = at;
	p.Color = color;
	p.TopSurface = Enum.SurfaceType.Smooth;
	p.BottomSurface = Enum.SurfaceType.Smooth;
	p.Parent = parent;
	return p;
}

function towable(kind: string, parent: Instance): Model {
	const key = kind === "crate" ? "crate_tow" : "battery_tow";
	const t = ReplicatedStorage.FindFirstChild(ART_FOLDER)?.FindFirstChild(key);
	if (!isLite() && t !== undefined && t.IsA("Model") && t.GetAttribute("Fallback") !== true) {
		const m = t.Clone();
		if (kind === "crate") {
			for (const d of m.GetDescendants()) {
				if (d.IsA("BasePart") && d.GetAttribute("Slot") === "primary") d.Color = COLORS.crate;
			}
		}
		m.Parent = parent;
		return m;
	}
	// Primitive fallback: a cube crate or a short battery cylinder.
	const m = new Instance("Model");
	const p = part("Body", kind === "crate" ? new Vector3(3.4, 3.4, 3.4) : new Vector3(3, 2.8, 2.8), Vector3.zero, COLORS[kind === "crate" ? "crate" : "battery"], m);
	if (kind !== "crate") p.Shape = Enum.PartType.Cylinder;
	p.CanCollide = false;
	m.PrimaryPart = p;
	m.Parent = parent;
	return m;
}

export function createDailyLocalWorld(): DailyLocalWorld {
	let folder: Folder | undefined;
	let spec: CourseSpec | undefined;
	let slot = 0;
	let boards = new Array<Board>();
	let snapshot: RunSnapshot | undefined;
	let localObjects = new Array<number>();
	/** Gate door parts by chunk then local cell. */
	let gates = new Map<string, Part>();
	let lasers = new Array<{ part: Part; chunk: number; cell: number }>();
	let roomFolder: Folder | undefined;
	let heldModel: Model | undefined;
	let laserConn: RBXScriptConnection | undefined;

	const centre = (x: number, y: number) => {
		const c = cellCentre(slot, x, y);
		return new Vector3(c.x, c.y, c.z);
	};

	function clear() {
		laserConn?.Disconnect();
		laserConn = undefined;
		folder?.Destroy();
		folder = undefined;
		spec = undefined;
		boards = [];
		gates = new Map();
		lasers = [];
		snapshot = undefined;
		heldModel = undefined;
		setInterior(false);
	}

	/** The course's wall blocks, cut at room boundaries so each piece takes its room's accent. */
	function wallRuns(s: CourseSpec) {
		return wallRunsByRoom(staticBlocks(courseGrid(s, COURSE_WIDTH)).wall, s.chunks);
	}

	/** Lit strips along the wall tops, in each room's accent glow. */
	function drawWallStrips(s: CourseSpec, parent: Instance) {
		const strips = new Instance("Folder");
		strips.Name = "WallStrips";
		for (const r of wallRuns(s)) {
			const a = cellCentre(slot, r.x, r.y);
			const b = cellCentre(slot, r.x + r.w - 1, r.y + r.h - 1);
			const strip = wallStrip(r.w, r.h);
			const color = Color3.fromHex(accentForRoom(r.room).glowHex);
			const p = part("WallStrip", new Vector3(strip.sizeX, WALL_STRIP.thickness, strip.sizeZ), new Vector3((a.x + b.x) / 2, a.y + WALL_HEIGHT + WALL_STRIP.thickness / 2, (a.z + b.z) / 2), color, strips);
			p.Material = Enum.Material.Neon;
			p.Transparency = WALL_STRIP.transparency;
			p.CanCollide = false;
			p.CanQuery = false;
			p.CanTouch = false;
			p.CastShadow = false;
		}
		strips.Parent = parent;
	}

	/**
	 * Each room's painted accents (in Lite too): its wall tops tinted toward the accent and a band
	 * round its walls just under the top. Plain painted parts, no Neon, no shadows.
	 */
	function drawWallAccents(s: CourseSpec, parent: Instance) {
		const accents = new Instance("Folder");
		accents.Name = "WallAccents";
		const wb = WALL_BAND;
		for (const r of wallRuns(s)) {
			const a = cellCentre(slot, r.x, r.y);
			const b = cellCentre(slot, r.x + r.w - 1, r.y + r.h - 1);
			const accent = accentForRoom(r.room);
			const cx = (a.x + b.x) / 2;
			const cz = (a.z + b.z) / 2;
			const sx = r.w * 4;
			const sz = r.h * 4;
			const cap = part("WallCap", new Vector3(sx, wb.capThickness, sz), new Vector3(cx, a.y + WALL_HEIGHT + wb.capThickness / 2, cz), Color3.fromHex(mixHex(DERELICT_PAINT.wallHex, accent.paintHex, wb.capTint)), accents);
			const band = part("WallBand", new Vector3(sx + wb.inset * 2, wb.height, sz + wb.inset * 2), new Vector3(cx, a.y + WALL_HEIGHT - wb.fromTop - wb.height / 2, cz), Color3.fromHex(accent.paintHex), accents);
			for (const p of [cap, band]) {
				p.Material = Enum.Material.SmoothPlastic;
				p.CanCollide = false;
				p.CanQuery = false;
				p.CanTouch = false;
				p.CastShadow = false;
			}
		}
		accents.Parent = parent;
	}

	/** One light over the current room, above the walls so it never blinds the camera. */
	function drawRoomLight(c: CourseSpec["chunks"][number], room: number, parent: Instance) {
		const at = roomLightAt(c.x0, c.y0, c.w, c.h, (x, y) => cellCentre(slot, x, y), WALL_HEIGHT);
		const holder = part("RoomLight", new Vector3(1, 1, 1), new Vector3(at.x, at.y, at.z), COLORS.bridge, parent);
		holder.Transparency = 1;
		holder.CanCollide = false;
		holder.CanQuery = false;
		holder.CanTouch = false;
		holder.CastShadow = false;
		const light = new Instance("PointLight");
		light.Color = Color3.fromHex(mixHex(ROOM_LIGHT.colorHex, accentForRoom(room).glowHex, ROOM_LIGHT_TINT));
		light.Brightness = ROOM_LIGHT.brightness;
		light.Range = ROOM_LIGHT.range;
		light.Shadows = false;
		light.Parent = holder;
	}

	// Lite switching mid-run (the automatic switch trips on a low frame rate): drop the strips and
	// the room light at once, or draw them again when Lite goes off. One connection for the
	// world's lifetime; it does nothing between runs.
	onLiteChanged((lite) => {
		if (!spec || !folder) return;
		folder.FindFirstChild("WallStrips")?.Destroy();
		roomFolder?.FindFirstChild("RoomLight")?.Destroy();
		if (lite) return;
		drawWallStrips(spec, folder);
		if (snapshot && roomFolder) drawRoomLight(spec.chunks[snapshot.chunk], snapshot.chunk, roomFolder);
	});

	function load(s: CourseSpec, courseSlot: number) {
		clear();
		spec = s;
		slot = courseSlot;
		folder = new Instance("Folder");
		folder.Name = "DailyLocalWorld";
		folder.Parent = Workspace;
		setInterior(true);
		drawWallAccents(s, folder);
		if (!isLite()) drawWallStrips(s, folder);
		boards = s.chunks.map((c) => makeBoard(chunkGrid(c)));
		s.chunks.forEach((c, k) => {
			const b = boards[k];
			for (let i = 0; i < b.kinds.size(); i++) {
				const x = c.x0 + (i % c.w);
				const y = c.y0 + math.floor(i / c.w);
				const at = centre(x, y);
				const kind = b.kinds[i];
				if (kind === "gate") {
					const door = part("Gate", new Vector3(4, WALL_HEIGHT, 4), at.add(new Vector3(0, WALL_HEIGHT / 2, 0)), COLORS.gate, folder!);
					door.Material = isLite() ? Enum.Material.SmoothPlastic : Enum.Material.ForceField;
					gates.set(`${k}:${i}`, door);
				} else if (kind === "laser") {
					const beam = part("Laser", new Vector3(3.8, 0.4, 0.4), at.add(new Vector3(0, 2.5, 0)), COLORS.laser, folder!);
					beam.Material = isLite() ? Enum.Material.SmoothPlastic : Enum.Material.Neon;
					beam.CanCollide = false;
					beam.CanQuery = false;
					lasers.push({ part: beam, chunk: k, cell: i });
				} else if (kind === "gap") {
					// The void is open below; this barrier stops a fall until the gap is bridged.
					const barrier = part("GapBarrier", new Vector3(4, BARRIER_HEIGHT, 4), at.add(new Vector3(0, BARRIER_HEIGHT / 2, 0)), COLORS.bridge, folder!);
					barrier.Transparency = 1;
					barrier.CanQuery = false;
					gates.set(`gap:${k}:${i}`, barrier);
				}
			}
		});
		// Lite hides the shared ribcage on this client only.
		if (isLite()) {
			for (const d of Workspace.GetDescendants()) {
				if (d.IsA("BasePart") && d.FindFirstAncestor("Ribcage") !== undefined && d.FindFirstAncestorWhichIsA("Folder")?.Name.sub(1, 13) === "DerelictHull_") {
					d.LocalTransparencyModifier = 1;
				}
			}
		}
		laserConn = RunService.RenderStepped.Connect(() => {
			if (!spec || !snapshot) return;
			const tick = math.floor((Workspace.GetServerTimeNow() - snapshot.chunkStartedAt) / STEP_SECONDS);
			for (const l of lasers) {
				const laserSpec = boards[l.chunk].laserAt[l.cell];
				const on = laserSpec !== undefined && (l.chunk !== snapshot.chunk || laserOn(laserSpec, tick));
				l.part.Transparency = on ? 0 : 0.85;
			}
			if (heldModel) {
				// The held object trails one cell behind the runner (it collides with nothing).
				const root = Players.LocalPlayer.Character?.FindFirstChild("HumanoidRootPart");
				if (root && root.IsA("BasePart")) {
					const behind = root.Position.sub(root.CFrame.LookVector.mul(4));
					heldModel.PivotTo(new CFrame(behind.X, centre(0, 0).Y + 1.5, behind.Z));
				}
			}
		});
	}

	function apply(s: RunSnapshot) {
		if (!spec || !folder) return;
		snapshot = s;
		const c = spec.chunks[s.chunk];
		const board = boards[s.chunk];
		localObjects = s.objects.map((o) => (o.held ? HELD : (o.y - c.y0) * c.w + (o.x - c.x0)));
		roomFolder?.Destroy();
		roomFolder = new Instance("Folder");
		roomFolder.Name = "Room";
		roomFolder.Parent = folder;
		heldModel = undefined;
		if (!isLite()) drawRoomLight(c, s.chunk, roomFolder);
		// Gates and gap barriers of this room follow the snapshot; other rooms stay closed.
		spec.chunks.forEach((ch, k) => {
			const b = boards[k];
			for (let i = 0; i < b.kinds.size(); i++) {
				if (b.kinds[i] === "gate") {
					const open = k === s.chunk && channelOpen(board, localObjects, b.channels[i], RULES);
					const door = gates.get(`${k}:${i}`);
					if (door) {
						door.Transparency = open ? 0.9 : 0.35;
						door.CanCollide = !open;
					}
				} else if (b.kinds[i] === "gap") {
					const bridged = k === s.chunk && localObjects.includes(i);
					const barrier = gates.get(`gap:${k}:${i}`);
					if (barrier) barrier.CanCollide = !bridged;
					if (bridged) {
						const at = centre(ch.x0 + (i % ch.w), ch.y0 + math.floor(i / ch.w));
						const slab = part("Bridge", new Vector3(4, 1, 4), at.sub(new Vector3(0, 0.5, 0)), COLORS.bridge, roomFolder!);
						slab.Material = Enum.Material.DiamondPlate;
					}
				}
			}
		});
		// Towables: this room from the snapshot; rooms ahead at their start cells.
		const draw = (kind: string, x: number, y: number, fixed: boolean) => {
			const m = towable(kind, roomFolder!);
			const at = centre(x, y);
			m.PivotTo(new CFrame(at.X, at.Y + (fixed && kind === "crate" ? -3.4 : 0), at.Z));
			// A resting object blocks its cell, as the rules say (a bridge is walked on instead).
			if (!(fixed && kind === "crate")) {
				const collider = part("Blocker", new Vector3(4, WALL_HEIGHT, 4), at.add(new Vector3(0, WALL_HEIGHT / 2, 0)), COLORS.bridge, roomFolder!);
				collider.Transparency = 1;
				collider.CanQuery = false;
			}
			return m;
		};
		for (const o of s.objects) {
			if (o.held) heldModel = towable(o.kind, roomFolder);
			else draw(o.kind, o.x, o.y, o.fixed);
		}
		const ahead = isLite() ? 0 : spec.chunks.size();
		for (let k = s.chunk + 1; k < ahead; k++) {
			const ch = spec.chunks[k];
			for (const o of ch.objects) draw(o.kind, ch.x0 + (o.cell % ch.w), ch.y0 + math.floor(o.cell / ch.w), false);
		}
	}

	return {
		load,
		apply,
		clear: () => {
			roomFolder?.Destroy();
			roomFolder = undefined;
			clear();
		},
		current: () => {
			if (!spec || !snapshot) return undefined;
			const c = spec.chunks[snapshot.chunk];
			return { board: boards[snapshot.chunk], objects: localObjects, x0: c.x0, y0: c.y0, w: c.w };
		},
	};
}
