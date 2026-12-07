// Dresses the Dock Ring with the restyled art (slice 1b): the sky faces, the deck surfaces, the
// dock platform under the dock bay, six dock pads, a parked salvage tug and the set pieces
// (station chunks, asteroids, the ring station overhead and the ringed planet). Runs on the
// server after World.buildWorld: dressSurfaces (sky and deck) at once, dressDockRing (the
// models) after AssetLoader.loadAll; every piece uses the template from AssetLoader, which is the
// mesh or its primitive fallback.
//
// Positions are hand-placed around slice 1's layout (deck centred on z = 50, dock bay at
// z = -40, wrecks drifting in from z = 140) and are tuned by eye in the Windows play test.
import { Lighting, Workspace } from "@rbxts/services";
import { imageUri } from "shared/art/loadPlan";
import { ART_IMAGES, ART_MODELS, ArtModelKey } from "shared/generated/art";
import { DOCK_BAY_CENTRE } from "shared/towserver/rules";
import { spawnArt } from "./AssetLoader";
import { ART_HITBOX_GROUP } from "./World";

/** Workspace folder for the dressing; slice 2 owns the gameplay pads and can reuse DockPads. */
export const DOCK_RING_ART_FOLDER = "DockRingArt";
export const DOCK_PADS_FOLDER = "DockPads";
export const PAD_COUNT = 6;

const DECK_TOP = 0;

interface Placement {
	readonly key: ArtModelKey;
	readonly name: string;
	readonly at: CFrame;
	readonly scale?: number;
	/** Landmarks stay streamed in everywhere (StreamingEnabled is on). */
	readonly persistent?: boolean;
	/**
	 * On-deck pieces get an invisible box with the model's bounds, because art meshes never
	 * collide (AssetLoader). Players stand on it; towed wrecks pass through it.
	 */
	readonly hitbox?: boolean;
}

function deg(d: number): number {
	return math.rad(d);
}

const SET_PIECES: ReadonlyArray<Placement> = [
	// The dock platform sits under the dock bay, flush with the deck.
	{
		key: "dock_platform",
		name: "DockPlatform",
		at: new CFrame(DOCK_BAY_CENTRE.x, DECK_TOP, DOCK_BAY_CENTRE.z),
		hitbox: true,
	},
	// One parked tug beside the dock (decoration, bible 4.3), nose toward the deck.
	{
		key: "ship_salvage_tug",
		name: "SalvageTug",
		at: new CFrame(DOCK_BAY_CENTRE.x + 24, DECK_TOP, DOCK_BAY_CENTRE.z + 4).mul(CFrame.Angles(0, deg(-90), 0)),
		hitbox: true,
	},
	// Station chunks and asteroids float beside the deck, below and above it.
	{ key: "env_station_chunk_a", name: "StationChunkA", at: new CFrame(-130, -30, 10).mul(CFrame.Angles(0, deg(35), deg(8))) },
	{ key: "env_station_chunk_b", name: "StationChunkB", at: new CFrame(140, -40, -70).mul(CFrame.Angles(0, deg(-120), 0)) },
	{ key: "env_asteroid_dock", name: "AsteroidA", at: new CFrame(-110, 20, 180).mul(CFrame.Angles(deg(20), deg(40), 0)) },
	{
		key: "env_asteroid_dock",
		name: "AsteroidB",
		at: new CFrame(120, 35, 230).mul(CFrame.Angles(deg(-10), deg(160), deg(15))),
		scale: 0.6,
	},
	// The landmark: the ring station arcing overhead (bible 4.5), and the ringed planet far behind.
	{
		key: "env_ring_station",
		name: "RingStation",
		at: new CFrame(0, -60, 40).mul(CFrame.Angles(deg(68), 0, deg(4))),
		persistent: true,
	},
	{
		key: "env_planet_ringed",
		name: "RingedPlanet",
		at: new CFrame(-700, -260, 1100).mul(CFrame.Angles(deg(12), deg(30), deg(-18))),
		scale: 2.5,
		persistent: true,
	},
];

/** One invisible, anchored box with the model's bounds (scaled), placed like the model. */
function addHitbox(p: Placement, m: Model): void {
	const model = ART_MODELS[p.key];
	const k = p.scale ?? 1;
	const min = model.boundsMin;
	const max = model.boundsMax;
	const box = new Instance("Part");
	box.Name = "Hitbox";
	box.Size = new Vector3(
		math.max(max.x - min.x, 0.2) * k,
		math.max(max.y - min.y, 0.2) * k,
		math.max(max.z - min.z, 0.2) * k,
	);
	// Bounds are in the template's own axes, with the pivot at the .glb origin.
	box.CFrame = p.at.mul(new CFrame(((min.x + max.x) / 2) * k, ((min.y + max.y) / 2) * k, ((min.z + max.z) / 2) * k));
	box.Anchored = true;
	box.CanCollide = true;
	box.CanQuery = false;
	box.CanTouch = false;
	box.Transparency = 1;
	box.CastShadow = false;
	box.CollisionGroup = ART_HITBOX_GROUP;
	box.Parent = m;
}

function place(p: Placement, parent: Instance): Model | undefined {
	const m = spawnArt(p.key, p.at, parent);
	if (m === undefined) return undefined;
	m.Name = p.name;
	if (p.scale !== undefined) {
		m.ScaleTo(p.scale);
		m.PivotTo(p.at);
	}
	if (p.hitbox === true) addHitbox(p, m);
	if (p.persistent === true) m.ModelStreamingMode = Enum.ModelStreamingMode.Persistent;
	return m;
}

function texture(face: Enum.NormalId, uri: string, tile: number, tint: Color3, parent: BasePart): void {
	const t = new Instance("Texture");
	t.Name = `Surface${face.Name}`;
	t.Face = face;
	t.Texture = uri;
	t.StudsPerTileU = tile;
	t.StudsPerTileV = tile;
	t.Color3 = tint;
	t.Transparency = 0.15;
	t.Parent = parent;
}

/** Tiles the deck with the uploaded colour maps; without ids the deck keeps its flat colour. */
function dressDeck(deck: BasePart): void {
	// Flat zone colour first: this is also the fallback (plan 1.10, environment surfaces).
	deck.Color = Color3.fromHex("#343A4E");
	deck.Material = Enum.Material.Metal;
	const tread = imageUri(ART_IMAGES.deck_tread_color.assetId);
	if (tread !== "") texture(Enum.NormalId.Top, tread, 16, Color3.fromHex("#8C97AF"), deck);
	const plating = imageUri(ART_IMAGES.hull_plating_color.assetId);
	if (plating !== "") {
		for (const face of [Enum.NormalId.Front, Enum.NormalId.Back, Enum.NormalId.Left, Enum.NormalId.Right]) {
			texture(face, plating, 12, Color3.fromHex("#5C6680"), deck);
		}
	}
}

/** Sets the six Dock Ring sky faces from the uploaded images; a missing face keeps the default. */
function dressSky(): void {
	let sky = Lighting.FindFirstChildWhichIsA("Sky");
	if (sky === undefined) {
		sky = new Instance("Sky");
		sky.Parent = Lighting;
	}
	const faces: ReadonlyArray<[string, string]> = [
		["SkyboxBk", imageUri(ART_IMAGES.sky_dockRing_Bk.assetId)],
		["SkyboxDn", imageUri(ART_IMAGES.sky_dockRing_Dn.assetId)],
		["SkyboxFt", imageUri(ART_IMAGES.sky_dockRing_Ft.assetId)],
		["SkyboxLf", imageUri(ART_IMAGES.sky_dockRing_Lf.assetId)],
		["SkyboxRt", imageUri(ART_IMAGES.sky_dockRing_Rt.assetId)],
		["SkyboxUp", imageUri(ART_IMAGES.sky_dockRing_Up.assetId)],
	];
	for (const [prop, uri] of faces) {
		if (uri === "") continue;
		if (prop === "SkyboxBk") sky.SkyboxBk = uri;
		else if (prop === "SkyboxDn") sky.SkyboxDn = uri;
		else if (prop === "SkyboxFt") sky.SkyboxFt = uri;
		else if (prop === "SkyboxLf") sky.SkyboxLf = uri;
		else if (prop === "SkyboxRt") sky.SkyboxRt = uri;
		else sky.SkyboxUp = uri;
	}
	sky.CelestialBodiesShown = false;
}

/**
 * The sky faces and the deck surfaces. They use images only, no models, so Boot runs this before
 * AssetLoader.loadAll: a slow model load never leaves the default sky and a bare deck.
 */
export function dressSurfaces(): void {
	dressSky();
	const world = Workspace.FindFirstChild("HaulbeamWorld");
	const deck = world?.FindFirstChild("Deck");
	if (deck !== undefined && deck.IsA("BasePart")) dressDeck(deck);
}

/** Places the model pieces. Needs AssetLoader.loadAll to have run. */
export function dressDockRing(): void {
	const folder = new Instance("Folder");
	folder.Name = DOCK_RING_ART_FOLDER;
	folder.Parent = Workspace;
	for (const p of SET_PIECES) place(p, folder);

	// Six pads in a row beside the dock bay, 10 studs apart (pads are 6 across, bible 4.3).
	const pads = new Instance("Folder");
	pads.Name = DOCK_PADS_FOLDER;
	pads.Parent = folder;
	for (let i = 0; i < PAD_COUNT; i++) {
		const x = (i - (PAD_COUNT - 1) / 2) * 10;
		place({ key: "pad_dock", name: `Pad${i + 1}`, at: new CFrame(x, DECK_TOP, DOCK_BAY_CENTRE.z - 22), hitbox: true }, pads);
	}
}
