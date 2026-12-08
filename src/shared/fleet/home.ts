// The home dock look (the hangar gate): where its pieces stand on a plot, the owner's name sign,
// and the primitive stand-in shown until the dock_home mesh loads. Pure: no Roblox services.
//
// Local frame of the home, the same as the dock_home mesh after AssetLoader: +Y up, the front
// (-Z, a CFrame's LookVector) faces the deck centre line and the plot's dock bay, X runs along the
// plot's short side. The origin is the plot centre at the world deck top (the plot origin). The
// gate stands on the back rim, at the plot's outer edge.
import { Vec3, vec } from "shared/tow/vec";
import { plotOrigin } from "./layout";

/** Child names in a plot Model. */
export const HOME_MODEL = "Home";
export const HOME_SIGN = "HomeSign";
/** CollectionService tag on the home's lights; the client turns them off in Lite mode. */
export const HOME_LIGHT_TAG = "HaulbeamHomeLight";
/** The art key of the home mesh (content/art.json5). */
export const HOME_ART_KEY = "dock_home";

/** BaseParts one home adds to a plot: the mesh (4 slot parts) or the stand-in, plus the sign. */
export const HOME_PARTS_PER_PLOT = 5;

/** Back edge of the plot in the local frame (+Z is the back): where the gate stands. */
export const HOME_GATE_Z = 18.6;

export interface HomeBox {
	readonly name: string;
	/** Centre in the home's local frame. */
	readonly centre: Vec3;
	readonly size: Vec3;
	/** Palette role: bone paint or hazard amber (bible 2.2). */
	readonly paint: "bone" | "hazard";
}

/** The owner's sign: a dark panel hung inside the arch, facing the front. */
export const HOME_SIGN_BOX = {
	centre: vec(0, 13, HOME_GATE_Z),
	size: vec(12, 3.6, 0.4),
} as const;

/**
 * The stand-in until the mesh loads (and for good if it never does): a square gate of two piers
 * and a header on the back rim, and a hazard strip along the front edge. Four parts.
 */
export const HOME_FALLBACK: ReadonlyArray<HomeBox> = [
	{ name: "PierLeft", centre: vec(-12.4, 9.5, HOME_GATE_Z), size: vec(2.6, 19, 1.2), paint: "bone" },
	{ name: "PierRight", centre: vec(12.4, 9.5, HOME_GATE_Z), size: vec(2.6, 19, 1.2), paint: "bone" },
	{ name: "Header", centre: vec(0, 19.8, HOME_GATE_Z), size: vec(27.4, 1.6, 1.2), paint: "bone" },
	{ name: "HazardEdge", centre: vec(0, 0.25, -18.6), size: vec(28, 0.5, 1.2), paint: "hazard" },
];

/** Unit vector a plot's front faces: toward the deck centre line (x = 0), where its bay is. */
export function homeFacing(plotIndex: number): Vec3 {
	return vec(plotOrigin(plotIndex).x < 0 ? 1 : -1, 0, 0);
}

/** Longest name the sign shows (Roblox display names are at most 20 characters). */
export const SIGN_NAME_MAX = 20;

/**
 * The sign's top line: the owner's display name, "OPEN DOCK" on a free plot, "HAULER" when the
 * plot is owned but no name is known (a smoke test fills plots without a Player). The name is
 * trimmed, control characters are dropped and it is cut to SIGN_NAME_MAX characters.
 */
export function signName(owner: number, displayName: string | undefined): string {
	if (owner === 0) return "OPEN DOCK";
	if (displayName === undefined) return "HAULER";
	const [noControl] = string.gsub(displayName, "%c", "");
	const [trimmed] = string.gsub(string.gsub(noControl, "^%s+", "")[0], "%s+$", "");
	if (trimmed.size() === 0) return "HAULER";
	const [length] = utf8.len(trimmed);
	if (!typeIs(length, "number")) return "HAULER";
	if (length <= SIGN_NAME_MAX) return trimmed;
	const cut = utf8.offset(trimmed, SIGN_NAME_MAX + 1);
	return cut === undefined ? trimmed : string.sub(trimmed, 1, cut - 1);
}

/** The sign's second line, in hazard amber (bible 2.2: amber is for dock numbers). */
export function signDock(plotIndex: number): string {
	return `DOCK ${plotIndex + 1}`;
}
