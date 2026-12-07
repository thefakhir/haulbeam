// Builds and dresses the zones past the Dock Ring (slice 5): the Ice Belt and Rust Moon decks,
// a frame at each gate, a Relay Pad stand in every zone and each zone's set pieces. The zones
// sit in a row along +Z on one long deck (content/zones.json5), so a player walks from the Dock
// Ring through the Ice Belt gate into the Ice Belt, and on to the Rust Moon.
//
// buildZoneWorld runs with World.buildWorld (plain parts, playable at once); dressZoneSurfaces
// tiles the decks with the uploaded colour maps; dressZones places the models after
// AssetLoader.loadAll. Every model has a primitive fallback from AssetLoader. Set-piece positions
// are local to each zone (like the content) and are tuned by eye in the Windows play test.
import { Workspace } from "@rbxts/services";
import { imageUri } from "shared/art/loadPlan";
import { ZONE_IDS, ZONES, ZoneId } from "shared/content/generatedZones";
import { ART_IMAGES, ART_MODELS, ArtImageKey, ArtModelKey } from "shared/generated/art";
import { ZONE_COLOURS } from "shared/look/zoneLook";
import { deckBox, gateVolume, landmarkPoint, relayPadBay, toWorld } from "shared/zones/layout";
import { spawnArt } from "./AssetLoader";
import { ART_HITBOX_GROUP } from "./World";

/** Workspace folders: the decks and gate frames (at once), and the models (after the art loads). */
export const ZONE_WORLD_FOLDER = "ZoneWorld";
export const ZONE_ART_FOLDER = "ZoneArt";
/** The Relay Pad stand of a zone is named RelayPad_<zone> (the smoke test looks for it). */
export const RELAY_PAD_PREFIX = "RelayPad_";

/** Trim, the frame colour of every built structure (bible 2.2). */
const TRIM = Color3.fromHex("#343A4E");

interface Surface {
	readonly flat: string;
	readonly material: Enum.Material;
	readonly top: { readonly image: ArtImageKey; readonly tint: string; readonly tile: number };
	readonly sides: { readonly image: ArtImageKey; readonly tint: string; readonly tile: number };
}

/** Deck looks per zone (the Dock Ring deck is World's, dressed by DockRingArt). */
const SURFACES: { readonly [K in ZoneId]?: Surface } = {
	ice_belt: {
		flat: "#2B4A66",
		material: Enum.Material.Metal,
		top: { image: "grating_color", tint: ZONE_COLOURS.iceBelt.rim, tile: 16 },
		sides: { image: "rock_color", tint: ZONE_COLOURS.iceBelt.key, tile: 12 },
	},
	rust_moon: {
		flat: "#4A2A22",
		material: Enum.Material.Slate,
		top: { image: "rock_color", tint: ZONE_COLOURS.rustMoon.accent, tile: 20 },
		sides: { image: "grating_color", tint: ZONE_COLOURS.rustMoon.key, tile: 12 },
	},
};

interface Piece {
	readonly key: ArtModelKey;
	readonly name: string;
	/** Local to the zone origin; yaw in degrees. */
	readonly x: number;
	readonly y: number;
	readonly z: number;
	readonly yaw?: number;
	readonly tilt?: number;
	readonly scale?: number;
	readonly hitbox?: boolean;
	readonly persistent?: boolean;
	/** Placed at the zone's landmark point instead of x, y, z. */
	readonly atLandmark?: boolean;
}

const PIECES: { readonly [K in ZoneId]?: ReadonlyArray<Piece> } = {
	ice_belt: [
		// The landmark: the frozen wreck in its ice block, beside the deck's far half.
		{ key: "env_ice_shard", name: "IceShard", x: 0, y: 0, z: 0, yaw: 30, atLandmark: true, hitbox: true, persistent: true },
		{ key: "env_ice_floe", name: "IceFloeA", x: 120, y: -20, z: 60, yaw: 70, tilt: 6 },
		{ key: "env_ice_floe", name: "IceFloeB", x: -125, y: -35, z: -90, yaw: -20, tilt: -8, scale: 1.3 },
		{ key: "env_ice_floe", name: "IceFloeC", x: 40, y: 0, z: 150, yaw: 10, hitbox: true, scale: 0.7 },
		{ key: "env_asteroid_ice", name: "IceRockA", x: 110, y: 30, z: -40, yaw: 120, tilt: 20 },
		{ key: "env_asteroid_ice", name: "IceRockB", x: -100, y: 45, z: 170, yaw: -60, tilt: -15, scale: 1.4 },
		{ key: "env_planet_ice", name: "IcePlanet", x: 900, y: -200, z: 700, yaw: 25, tilt: 10, scale: 2.5, persistent: true },
	],
	rust_moon: [
		// The landmark: the dead mining crawler parked on the deck's far half.
		{ key: "env_rust_crawler", name: "RustCrawler", x: 0, y: 0, z: 0, yaw: -35, atLandmark: true, hitbox: true, persistent: true },
		{ key: "env_rust_mesa", name: "RustMesaA", x: -60, y: 0, z: 140, yaw: 15, hitbox: true },
		{ key: "env_rust_mesa", name: "RustMesaB", x: 125, y: -25, z: -60, yaw: 100, scale: 1.4 },
		{ key: "env_crater_rust", name: "CraterA", x: 30, y: 0, z: 60, yaw: 40 },
		{ key: "env_crater_rust", name: "CraterB", x: -40, y: 0, z: -140, yaw: -70, scale: 0.8 },
		{ key: "env_asteroid_rust", name: "RustRockA", x: -115, y: 25, z: 30, yaw: 80, tilt: 25, scale: 1.5 },
		{ key: "env_asteroid_rust", name: "RustRockB", x: 105, y: 40, z: 180, yaw: -40, tilt: -20 },
		{ key: "env_planet_rustmoon", name: "RustPlanet", x: -950, y: -250, z: 800, yaw: -30, tilt: 8, scale: 2.5, persistent: true },
	],
};

function part(name: string, size: Vector3, cframe: CFrame, color: Color3, parent: Instance): Part {
	const p = new Instance("Part");
	p.Name = name;
	p.Anchored = true;
	p.Size = size;
	p.CFrame = cframe;
	p.Color = color;
	p.TopSurface = Enum.SurfaceType.Smooth;
	p.BottomSurface = Enum.SurfaceType.Smooth;
	p.Parent = parent;
	return p;
}

/** A frame around a gate: two pylons and a beam in Trim, with a Glow strip in the zone accent. */
function buildGateFrame(zone: ZoneId, parent: Instance): void {
	const v = gateVolume(zone);
	if (v === undefined) return;
	const accent = Color3.fromHex(ZONE_COLOURS[ZONES[zone].look].accent);
	const frame = new Instance("Model");
	frame.Name = `GateFrame_${zone}`;
	const height = v.halfSize.y * 2 + 4;
	const top = v.centre.y + v.halfSize.y + 2;
	for (const side of [-1, 1]) {
		const x = v.centre.x + side * (v.halfSize.x + 2);
		part("Pylon", new Vector3(4, height, 6), new CFrame(x, height / 2, v.centre.z), TRIM, frame);
		const glow = part("Glow", new Vector3(0.6, height - 4, 0.6), new CFrame(x - side * 2.2, height / 2, v.centre.z), accent, frame);
		glow.Material = Enum.Material.Neon;
		glow.CanCollide = false;
	}
	part("Beam", new Vector3(v.halfSize.x * 2 + 8, 3, 6), new CFrame(v.centre.x, top, v.centre.z), TRIM, frame);
	const strip = part("Glow", new Vector3(v.halfSize.x * 2, 0.6, 0.6), new CFrame(v.centre.x, top - 1.8, v.centre.z), accent, frame);
	strip.Material = Enum.Material.Neon;
	strip.CanCollide = false;
	frame.Parent = parent;
}

/**
 * The decks of the zones past the Dock Ring and the gate frames. Plain parts, so the zones are
 * playable before any art loads. Runs once, from Boot after World.buildWorld.
 */
export function buildZoneWorld(): void {
	const folder = new Instance("Folder");
	folder.Name = ZONE_WORLD_FOLDER;
	folder.Parent = Workspace;
	for (const zone of ZONE_IDS) {
		const surface = SURFACES[zone];
		if (surface !== undefined) {
			const d = deckBox(zone);
			const deck = part(
				`Deck_${zone}`,
				new Vector3(d.halfSize.x * 2, d.halfSize.y * 2, d.halfSize.z * 2),
				new CFrame(d.centre.x, d.centre.y, d.centre.z),
				Color3.fromHex(surface.flat),
				folder,
			);
			deck.Material = surface.material;
		}
		buildGateFrame(zone, folder);
	}
}

function texture(face: Enum.NormalId, uri: string, tile: number, tint: string, parent: BasePart): void {
	const t = new Instance("Texture");
	t.Name = `Surface${face.Name}`;
	t.Face = face;
	t.Texture = uri;
	t.StudsPerTileU = tile;
	t.StudsPerTileV = tile;
	t.Color3 = Color3.fromHex(tint);
	t.Transparency = 0.15;
	t.Parent = parent;
}

/** Tiles the zone decks with the uploaded colour maps; without ids a deck keeps its flat colour. */
export function dressZoneSurfaces(): void {
	const folder = Workspace.FindFirstChild(ZONE_WORLD_FOLDER);
	for (const zone of ZONE_IDS) {
		const surface = SURFACES[zone];
		const deck = folder?.FindFirstChild(`Deck_${zone}`);
		if (surface === undefined || deck === undefined || !deck.IsA("BasePart")) continue;
		const top = imageUri(ART_IMAGES[surface.top.image].assetId);
		if (top !== "") texture(Enum.NormalId.Top, top, surface.top.tile, surface.top.tint, deck);
		const sides = imageUri(ART_IMAGES[surface.sides.image].assetId);
		if (sides === "") continue;
		for (const face of [Enum.NormalId.Front, Enum.NormalId.Back, Enum.NormalId.Left, Enum.NormalId.Right]) {
			texture(face, sides, surface.sides.tile, surface.sides.tint, deck);
		}
	}
}

/** One invisible, anchored box with the model's bounds (scaled), placed like the model. */
function addHitbox(key: ArtModelKey, at: CFrame, k: number, m: Model): void {
	const model = ART_MODELS[key];
	const min = model.boundsMin;
	const max = model.boundsMax;
	const box = new Instance("Part");
	box.Name = "Hitbox";
	box.Size = new Vector3(
		math.max(max.x - min.x, 0.2) * k,
		math.max(max.y - min.y, 0.2) * k,
		math.max(max.z - min.z, 0.2) * k,
	);
	box.CFrame = at.mul(new CFrame(((min.x + max.x) / 2) * k, ((min.y + max.y) / 2) * k, ((min.z + max.z) / 2) * k));
	box.Anchored = true;
	box.CanCollide = true;
	box.CanQuery = false;
	box.CanTouch = false;
	box.Transparency = 1;
	box.CastShadow = false;
	box.CollisionGroup = ART_HITBOX_GROUP;
	box.Parent = m;
}

function placePiece(zone: ZoneId, p: Piece, parent: Instance): Model | undefined {
	const origin = p.atLandmark === true ? landmarkPoint(zone) : toWorld(zone, { x: p.x, y: p.y, z: p.z });
	const at = new CFrame(origin.x, origin.y, origin.z).mul(
		CFrame.Angles(math.rad(p.tilt ?? 0), math.rad(p.yaw ?? 0), 0),
	);
	const m = spawnArt(p.key, at, parent);
	if (m === undefined) return undefined;
	m.Name = p.name;
	if (p.scale !== undefined) {
		m.ScaleTo(p.scale);
		m.PivotTo(at);
	}
	if (p.hitbox === true) addHitbox(p.key, at, p.scale ?? 1, m);
	if (p.persistent === true) m.ModelStreamingMode = Enum.ModelStreamingMode.Persistent;
	return m;
}

/** The pad_relay stand under each zone's Relay Pad bay, flush with the deck. */
function placeRelayPad(zone: ZoneId, parent: Instance): Model | undefined {
	const bay = relayPadBay(zone);
	const floor = bay.centre.y - bay.halfSize.y;
	const at = new CFrame(bay.centre.x, floor, bay.centre.z);
	const m = spawnArt("pad_relay", at, parent);
	if (m === undefined) return undefined;
	m.Name = `${RELAY_PAD_PREFIX}${zone}`;
	// The bay is wider than the 8-stud mesh: scale it to cover the bay.
	const model = ART_MODELS.pad_relay;
	const k = (bay.halfSize.x * 2) / math.max(model.boundsMax.x - model.boundsMin.x, 1);
	m.ScaleTo(k);
	m.PivotTo(at);
	// No hitbox: a box over the whole bay would be a waist-high invisible block. The mesh never
	// collides, so players walk over the pad on the deck.
	return m;
}

/** Places every zone's Relay Pad stand and set pieces. Needs AssetLoader.loadAll to have run. */
export function dressZones(): void {
	const folder = new Instance("Folder");
	folder.Name = ZONE_ART_FOLDER;
	folder.Parent = Workspace;
	for (const zone of ZONE_IDS) {
		placeRelayPad(zone, folder);
		for (const p of PIECES[zone] ?? []) placePiece(zone, p, folder);
	}
}
