// Builds the slice-1 world in code: a deck to stand on, a spawn point, the dock bay and the
// collision groups. Runs before any character loads.
import { Workspace } from "@rbxts/services";
import { TOW } from "shared/content/generated";
import { DOCK_BAY_PART, PHYSICAL_WRECKS_FOLDER } from "shared/tow/contract";
import { BayVolume, dockBay } from "shared/towserver/rules";

/** Collision groups. Wrecks never collide with characters or each other, so a tow can't fling anyone. */
export const WRECK_GROUP = "HaulbeamWrecks";
export const CHARACTER_GROUP = "HaulbeamCharacters";
/** Invisible boxes under on-deck art: characters stand on them, towed wrecks pass through. */
export const ART_HITBOX_GROUP = "HaulbeamArtHitboxes";

/** The dock bay the server checks against; the DockBay part the client checks has the same box. */
export const DOCK_BAY: BayVolume = dockBay(TOW.dockBayRadiusStuds);

function part(name: string, size: Vector3, position: Vector3, color: Color3, parent: Instance): Part {
	const p = new Instance("Part");
	p.Name = name;
	p.Anchored = true;
	p.Size = size;
	p.Position = position;
	p.Color = color;
	p.TopSurface = Enum.SurfaceType.Smooth;
	p.BottomSurface = Enum.SurfaceType.Smooth;
	p.Parent = parent;
	return p;
}

export function buildWorld(): void {
	Workspace.RegisterCollisionGroup(WRECK_GROUP);
	Workspace.RegisterCollisionGroup(CHARACTER_GROUP);
	Workspace.CollisionGroupSetCollidable(WRECK_GROUP, CHARACTER_GROUP, false);
	Workspace.CollisionGroupSetCollidable(WRECK_GROUP, WRECK_GROUP, false);
	Workspace.RegisterCollisionGroup(ART_HITBOX_GROUP);
	Workspace.CollisionGroupSetCollidable(ART_HITBOX_GROUP, WRECK_GROUP, false);

	const world = new Instance("Folder");
	world.Name = "HaulbeamWorld";
	world.Parent = Workspace;

	part("Deck", new Vector3(160, 2, 260), new Vector3(0, -1, 50), Color3.fromRGB(40, 46, 58), world);

	const spawn = new Instance("SpawnLocation");
	spawn.Name = "Spawn";
	spawn.Anchored = true;
	spawn.Size = new Vector3(8, 1, 8);
	spawn.Position = new Vector3(0, 0.5, -10);
	spawn.Neutral = true;
	spawn.Duration = 0;
	spawn.Parent = world;

	const c = DOCK_BAY.centre;
	const h = DOCK_BAY.halfSize;
	// Axis-aligned, so the server's box check and the client's part-box check agree.
	const bay = part(
		DOCK_BAY_PART,
		new Vector3(h.x * 2, h.y * 2, h.z * 2),
		new Vector3(c.x, c.y, c.z),
		Color3.fromRGB(0, 200, 255),
		Workspace,
	);
	bay.CanCollide = false;
	bay.CanQuery = false;
	bay.CanTouch = false;
	bay.Transparency = 0.85;

	const wrecks = new Instance("Folder");
	wrecks.Name = PHYSICAL_WRECKS_FOLDER;
	wrecks.Parent = Workspace;
}
