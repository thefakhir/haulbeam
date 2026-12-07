// The Derelict Hull look on the shared, greedy-merged course Parts: built-in Roblox materials in
// the Derelict Hull zone colours (art bible section 3: key #9FB4C8, rim #FF6B3D, accent #3FF0FF),
// plates in the rim orange, sockets in the accent cyan, checkpoint strips in the Glow slot, and
// the Colossus ribcage landmark (env_ribcage_module) arching over the set-piece rooms.
// Per-runner pieces (crates, batteries, gates, bridges, lasers) are drawn by the client
// (DailyLocalWorld). Every piece has a fallback: the Parts are the course, the ribcage is
// decoration and is skipped when its template is missing.
import { CourseSpec } from "@haulbeam/seeded-chunk-grid";
import { CourseGrid } from "shared/daily/layout";
import { spawnArt, template } from "./AssetLoader";

const HULL = {
	wall: Color3.fromHex("#2B3644"),
	floor: Color3.fromHex("#3B4859"),
	plate: Color3.fromHex("#FF6B3D"),
	socket: Color3.fromHex("#3FF0FF"),
	checkpoint: Color3.fromHex("#9FB4C8"),
};

/** Studs between ribcage modules (the module repeats every 16 studs). */
const RIB_SPACING = 16;

function style(part: BasePart): void {
	switch (part.Name) {
		case "Wall":
			part.Material = Enum.Material.Metal;
			part.Color = HULL.wall;
			break;
		case "Floor":
			part.Material = Enum.Material.DiamondPlate;
			part.Color = HULL.floor;
			break;
		case "Plate":
			part.Material = Enum.Material.Neon;
			part.Color = HULL.plate;
			break;
		case "Socket":
			part.Material = Enum.Material.Neon;
			part.Color = HULL.socket;
			break;
		case "Checkpoint":
			part.Material = Enum.Material.Neon;
			part.Color = HULL.checkpoint;
			break;
		default:
			break;
	}
}

/**
 * Colours the static parts and places the ribcage over set-piece rooms. `cellWorld` maps a
 * course cell to its world centre at floor level.
 */
export function dressCourse(folder: Folder, spec: CourseSpec, _grid: CourseGrid, cellWorld: (x: number, y: number) => Vector3): void {
	for (const d of folder.GetChildren()) if (d.IsA("BasePart")) style(d);
	if (template("env_ribcage_module") === undefined) return;
	for (const c of spec.chunks) {
		if (c.pool !== "setpiece") continue;
		const west = cellWorld(c.x0, c.y0);
		const east = cellWorld(c.x0 + c.w - 1, c.y0);
		const centreX = (west.X + east.X) / 2;
		const lengthStuds = c.h * 4;
		for (let z = RIB_SPACING / 2; z < lengthStuds; z += RIB_SPACING) {
			const at = new CFrame(centreX, west.Y, west.Z + 2 - z);
			const rib = spawnArt("env_ribcage_module", at, folder);
			if (rib) rib.Name = "Ribcage";
		}
	}
}
