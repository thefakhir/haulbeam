// What the Registry screen draws (slice 7), worked out from a book and content, plus the two bits
// of geometry the client needs: the fixed preview camera for a bot's ViewportFrame and the
// notched corner of a station-terminal panel. The client UI only lays these out.
// Pure: no Roblox services.
import { familyOf, modelOf, rarityOf } from "shared/collection/catalog";
import { ModelId, RarityId, SIZES, VARIANTS } from "shared/content/generatedCollection";
import { REGISTRY_PAGES, STRETCH_PAGES, StretchPageKind } from "shared/content/generatedRegistry";
import { RegistryBook, progressOf } from "./book";

/** The rarity card frame image of each tier (art/src/ui/decals.py, uploaded in slice 4). */
export const FRAME_IMAGE_KEYS: { readonly [K in RarityId]: string } = {
	C: "frame_common",
	U: "frame_uncommon",
	R: "frame_rare",
	E: "frame_epic",
	L: "frame_legendary",
};

/** Text shown for a model the player has not seen. */
export const UNSEEN_TITLE = "???";

export interface GridCell {
	readonly model: ModelId;
	readonly seen: boolean;
	/** The model's name, or "???" while unseen. */
	readonly title: string;
	/** Tier details only once seen; an unseen card does not give its tier away. */
	readonly rarity: RarityId | undefined;
	readonly rarityColorHex: string | undefined;
	readonly frameKey: string | undefined;
}

export interface GridPage {
	readonly index: number;
	readonly family: string;
	readonly title: string;
	readonly cells: ReadonlyArray<GridCell>;
	/** "3/5 seen". */
	readonly progressText: string;
	/** "Beam colour: 1 more" or "Beam colour unlocked". */
	readonly rewardText: string;
	readonly rewarded: boolean;
	readonly emblemKey: string;
}

/** Rewarded pages, then the stretch pages. */
export function pageCount(): number {
	return REGISTRY_PAGES.size() + STRETCH_PAGES.size();
}

/** The stretch page kind at a page index, or undefined for a rewarded page. */
export function stretchKindAt(index: number): StretchPageKind | undefined {
	const i = index - REGISTRY_PAGES.size();
	return i >= 0 && i < STRETCH_PAGES.size() ? STRETCH_PAGES[i].kind : undefined;
}

/** One rewarded page: a family's models as cards, silhouettes for the unseen. */
export function gridPage(book: RegistryBook, index: number): GridPage | undefined {
	const page = REGISTRY_PAGES[index];
	if (page === undefined) return undefined;
	const progress = progressOf(book).pages[index];
	const cells = page.models.map((id): GridCell => {
		const seen = book[id] !== undefined;
		const m = modelOf(id);
		const r = rarityOf(m.rarity);
		return {
			model: id,
			seen,
			title: seen ? m.displayName : UNSEEN_TITLE,
			rarity: seen ? m.rarity : undefined,
			rarityColorHex: seen ? r.colorHex : undefined,
			frameKey: seen ? FRAME_IMAGE_KEYS[m.rarity] : undefined,
		};
	});
	const more = progress.needed - progress.seen;
	return {
		index,
		family: page.family,
		title: familyOf(page.family).displayName,
		cells,
		progressText: `${progress.seen}/${progress.total} seen`,
		rewardText: progress.rewarded ? "Beam colour unlocked" : `Beam colour: ${more} more`,
		rewarded: progress.rewarded,
		emblemKey: `emblem_${page.family}`,
	};
}

/** The header line: overall models seen and the banner. */
export function overallText(book: RegistryBook): string {
	const p = progressOf(book);
	const banner = p.bannerEarned ? "Dock banner unlocked" : `Dock banner: ${p.needed - p.seen} more`;
	return `${p.seen}/${p.total} models · ${banner}`;
}

export interface StretchRow {
	readonly model: ModelId;
	readonly title: string;
	/** One flag per size or variant, in content order. */
	readonly have: ReadonlyArray<boolean>;
}

export interface StretchPageView {
	readonly kind: StretchPageKind;
	readonly title: string;
	/** Column labels: size or variant names. */
	readonly columns: ReadonlyArray<string>;
	/** Seen models only, in content order. */
	readonly rows: ReadonlyArray<StretchRow>;
	readonly have: number;
	/** Every model on the rewarded pages times every column. */
	readonly total: number;
	/** "34/150 found · progress only". */
	readonly progressText: string;
}

/** A stretch page: progress only, no reward. */
export function stretchPage(book: RegistryBook, kind: StretchPageKind): StretchPageView {
	const columns = kind === "sizes" ? SIZES.map((s) => s.displayName) : VARIANTS.map((v) => v.displayName);
	const rows = new Array<StretchRow>();
	let have = 0;
	let models = 0;
	for (const page of REGISTRY_PAGES) {
		for (const id of page.models) {
			models += 1;
			const e = book[id];
			if (e === undefined) continue;
			const mask = kind === "sizes" ? e.sizes : e.variants;
			const flags = columns.map((_, bit) => bit32.band(mask, bit32.lshift(1, bit)) !== 0);
			for (const f of flags) if (f) have += 1;
			rows.push({ model: id, title: modelOf(id).displayName, have: flags });
		}
	}
	const total = models * columns.size();
	const title = STRETCH_PAGES.find((p) => p.kind === kind)?.displayName ?? kind;
	return { kind, title, columns, rows, have, total, progressText: `${have}/${total} found · progress only` };
}

export interface Vec3Like {
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

export interface PreviewCamera {
	readonly position: Vec3Like;
	readonly target: Vec3Like;
	/** Vertical field of view in degrees. */
	readonly fieldOfView: number;
}

/** The fixed preview camera of the art bible's renders: yaw 30 degrees, pitch 15 down, FOV 35. */
export const PREVIEW_YAW_DEGREES = 30;
export const PREVIEW_PITCH_DEGREES = 15;
export const PREVIEW_FOV_DEGREES = 35;
/** Room around the model's bounding sphere. */
const PREVIEW_MARGIN = 1.1;

/**
 * Camera for a model whose template bounds are min..max (template axes: +Y up, front facing -Z).
 * The camera sits in front of the model, turned 30 degrees to the model's right and raised to look
 * 15 degrees down at the bounds centre, far enough that the bounding sphere fits the view.
 */
export function previewCamera(min: Vec3Like, max: Vec3Like): PreviewCamera {
	const target = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
	const dx = max.x - min.x;
	const dy = max.y - min.y;
	const dz = max.z - min.z;
	const radius = math.max(math.sqrt(dx * dx + dy * dy + dz * dz) / 2, 0.1);
	const halfFov = math.rad(PREVIEW_FOV_DEGREES / 2);
	const distance = (radius / math.sin(halfFov)) * PREVIEW_MARGIN;
	const yaw = math.rad(PREVIEW_YAW_DEGREES);
	const pitch = math.rad(PREVIEW_PITCH_DEGREES);
	// Front is -Z. Turning by +yaw about +Y moves the camera toward the model's right (+X when
	// the model faces -Z and the viewer looks at its front).
	const horizontal = distance * math.cos(pitch);
	return {
		position: {
			x: target.x + horizontal * math.sin(yaw),
			y: target.y + distance * math.sin(pitch),
			z: target.z - horizontal * math.cos(yaw),
		},
		target,
		fieldOfView: PREVIEW_FOV_DEGREES,
	};
}

/**
 * A station-terminal panel has its top-right corner cut (bible 6.2: 14 px). The client draws the
 * cut with a UIGradient turned 45 degrees: everything past this point along the gradient is fully
 * transparent. If the gradient runs in pixel space, a W x H panel spans (W + H) / sqrt(2) along
 * the diagonal and this point cuts exactly `cut` px along each edge. If Roblox stretches the
 * gradient to the frame (normalised space), the cut is 2 * cut * W / (W + H) along the top and
 * 2 * cut * H / (W + H) down the side: still `cut` px on average, a little off 45 degrees on a
 * wide panel. Either way it reads as the notch; the exact angle is checked by eye.
 */
export function notchGradientPoint(width: number, height: number, cut: number): number {
	if (width <= 0 || height <= 0) return 1;
	return math.clamp(1 - cut / (width + height), 0, 1);
}
