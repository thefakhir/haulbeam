// How mutations show on a bot (art bible 2.7 and 5.4): aura, overlay and particles on the same
// meshes, never a new mesh or texture. This module is the pure plan: which parts to tint, at most
// one overlay shell, at most 12 aura particles per bot, at most one light, the Ionized arc. Each
// client applies it (client/controllers/MutationLook.ts) for its own Lite mode, like the rarity
// look. Pure: no Roblox services.
//
// Rules the plan keeps:
// - the bot stays within MAX_BOT_OBJECTS objects: the overlay shell is the only part it adds, and
//   it is left out (its Lite tint used instead) when it would not fit;
// - one translucent layer: a bot that already shows the Epic shell gets no mutation shell;
// - at most PARTICLES_PER_BOT aura particles alive per bot, shared by its mutations in order;
// - one mutation light per bot (Void-Touched underglow first, then the Solar-Flared pulse);
// - Lite mode: tints only, no shell, particles, light or arc; Void-Touched is plain dark.
import { MUTATIONS, MutationId } from "shared/content/generatedWeather";
import { MAX_BOT_OBJECTS } from "shared/collection/looks";
import { countedMutations, mutationOf } from "./mutations";

/** Most aura particles alive at once on one bot (bible 5.4). */
export const PARTICLES_PER_BOT = 12;

/** Which parts a tint recolours: the trim slot, about 30% of the Primary parts, or all Primary parts. */
export type TintTarget = "trim" | "primaryPatches" | "primary";
/** Roblox material names the client maps to Enum.Material. */
export type LookMaterial = "Neon" | "Foil" | "Ice" | "Glass" | "SmoothPlastic";

export interface MutationTint {
	readonly mutation: MutationId;
	readonly target: TintTarget;
	readonly hex: string;
	readonly material: LookMaterial;
}

export interface MutationShell {
	readonly mutation: MutationId;
	readonly hex: string;
	readonly material: LookMaterial;
	/** 0..1; the shell's Transparency is 1 - opacity. */
	readonly opacity: number;
	/** Size of the copy relative to the part it covers. */
	readonly scale: number;
}

export interface MutationParticles {
	readonly mutation: MutationId;
	readonly hex: string;
	/** Particles alive at once (emit rate = count / lifetime). */
	readonly count: number;
	readonly lifetimeSeconds: number;
	readonly speed: number;
	readonly size: number;
}

export interface MutationLight {
	readonly mutation: MutationId;
	readonly hex: string;
	readonly brightness: number;
	readonly range: number;
	/** Placed under the bot (Void-Touched underglow) instead of at its centre. */
	readonly under: boolean;
	/** A brightness pulse with this period; it needs a slot from the client's pulse budget. */
	readonly pulseSeconds?: number;
}

export interface MutationArc {
	readonly mutation: MutationId;
	readonly hex: string;
	/** Seconds between arcs: a random gap from min to max. */
	readonly minGapSeconds: number;
	readonly maxGapSeconds: number;
	readonly flashSeconds: number;
}

export interface MutationLookPlan {
	/** Applied in order; a later tint wins on the same parts. */
	readonly tints: ReadonlyArray<MutationTint>;
	readonly shell?: MutationShell;
	readonly particles: ReadonlyArray<MutationParticles>;
	readonly light?: MutationLight;
	readonly arc?: MutationArc;
	/** Parts the plan adds to the bot (the shell). */
	readonly extraObjects: number;
}

/** What the bot already has, so the plan stays inside the budgets. */
export interface LookBudget {
	/** The bot's own parts. */
	readonly ownParts: number;
	/** Parts the rarity look added (the Epic shell). */
	readonly rarityExtras: number;
}

interface MutationStyle {
	/** Tint in both modes (Rusted-Gold patches). */
	readonly tint?: { readonly target: TintTarget; readonly material: LookMaterial };
	/** Tint in Lite mode, or when the full look's shell or light cannot be shown. */
	readonly liteTint?: { readonly target: TintTarget; readonly hex?: string };
	/** Tint in the full look only (Ionized neon strips). */
	readonly fullTint?: { readonly target: TintTarget; readonly material: LookMaterial };
	readonly shell?: { readonly material: LookMaterial; readonly opacity: number; readonly scale: number };
	readonly particles?: { readonly count: number; readonly lifetimeSeconds: number; readonly speed: number; readonly size: number };
	readonly light?: { readonly brightness: number; readonly range: number; readonly under: boolean; readonly pulseSeconds?: number };
	readonly arc?: { readonly minGapSeconds: number; readonly maxGapSeconds: number; readonly flashSeconds: number };
}

/**
 * The look of each mutation. Colours come from content (auraHex, shellHex); the numbers are
 * starting points to tune in the Windows play test.
 */
const STYLES: { readonly [K in MutationId]: MutationStyle } = {
	// Ice crust: a pale Ice shell over the largest Primary part, plus slow motes.
	frosted: {
		shell: { material: "Ice", opacity: 0.35, scale: 1.06 },
		particles: { count: 4, lifetimeSeconds: 3, speed: 0.6, size: 0.25 },
		liteTint: { target: "trim" },
	},
	// Gold foil on about 30% of the Primary parts (the trim on a bot with one Primary part).
	rusted_gold: {
		tint: { target: "primaryPatches", material: "Foil" },
		particles: { count: 3, lifetimeSeconds: 1.5, speed: 1, size: 0.2 },
	},
	// Blue edge strips (the trim in Neon) and one arc every 2-4 s.
	ionized: {
		fullTint: { target: "trim", material: "Neon" },
		arc: { minGapSeconds: 2, maxGapSeconds: 4, flashSeconds: 0.15 },
		liteTint: { target: "trim" },
	},
	// An orange light pulsing with a 1.2 s period, and flare sparks.
	solar_flared: {
		light: { brightness: 2, range: 8, under: false, pulseSeconds: 1.2 },
		particles: { count: 5, lifetimeSeconds: 1, speed: 2, size: 0.3 },
		liteTint: { target: "trim" },
	},
	// A black glass shell with a purple underglow; plain dark in Lite.
	void_touched: {
		shell: { material: "Glass", opacity: 0.55, scale: 1.08 },
		light: { brightness: 1.5, range: 8, under: true },
		particles: { count: 6, lifetimeSeconds: 2.5, speed: 0.4, size: 0.3 },
		liteTint: { target: "primary" },
	},
	// Echo (the daily reward) shows as a capped Highlight, built with the daily; nothing here yet.
	echo: {},
};

/** The Primary parts a Rusted-Gold patch covers: about 30%, rounded; 0 means "use the trim". */
export function patchCount(primaryParts: number): number {
	return math.floor(primaryParts * 0.3 + 0.5);
}

/** The colour of a mutation's Lite or fallback tint: the shell colour if it has one, else its aura. */
function tintHex(mutation: MutationId, hex?: string): string {
	const m = mutationOf(mutation);
	return hex ?? m.shellHex ?? m.auraHex;
}

/** The look plan for a bot's mutations (unknown ids ignored) in this Lite mode, within budget. */
export function mutationLookPlan(muts: ReadonlyArray<string> | undefined, lite: boolean, budget: LookBudget): MutationLookPlan {
	const tints = new Array<MutationTint>();
	const particles = new Array<MutationParticles>();
	let shell: MutationShell | undefined;
	let light: MutationLight | undefined;
	let arc: MutationArc | undefined;
	let particlesLeft = PARTICLES_PER_BOT;
	// Void-Touched claims the shell and the light before the others, whatever the roll order.
	const ids = countedMutations(muts);
	const order = new Array<MutationId>();
	for (const id of ids) if (id === "void_touched") order.push(id);
	for (const id of ids) if (id !== "void_touched") order.push(id);
	const shellFits = budget.rarityExtras === 0 && budget.ownParts + budget.rarityExtras + 1 <= MAX_BOT_OBJECTS;

	for (const id of order) {
		const style = STYLES[id];
		const m = mutationOf(id);
		let fallback = lite;
		if (style.tint) tints.push({ mutation: id, target: style.tint.target, hex: m.auraHex, material: style.tint.material });
		if (!lite) {
			if (style.fullTint) tints.push({ mutation: id, target: style.fullTint.target, hex: m.auraHex, material: style.fullTint.material });
			if (style.shell) {
				if (shellFits && shell === undefined) {
					shell = { mutation: id, hex: m.shellHex ?? m.auraHex, ...style.shell };
				} else {
					fallback = true;
				}
			}
			if (style.light) {
				if (light === undefined) light = { mutation: id, hex: m.auraHex, ...style.light };
				else fallback = true;
			}
			if (style.particles && particlesLeft > 0) {
				const count = math.min(style.particles.count, particlesLeft);
				particlesLeft -= count;
				particles.push({ mutation: id, hex: m.auraHex, ...style.particles, count });
			}
			if (style.arc && arc === undefined) arc = { mutation: id, hex: m.auraHex, ...style.arc };
		}
		if (fallback && style.liteTint) {
			tints.push({ mutation: id, target: style.liteTint.target, hex: tintHex(id, style.liteTint.hex), material: "SmoothPlastic" });
		}
	}
	// Tints run in content order, so the stronger mutation wins where two tint the same parts.
	const rank = new Map<MutationId, number>();
	MUTATIONS.forEach((m, i) => rank.set(m.id, i));
	const ordered = [...tints];
	ordered.sort((a, b) => (rank.get(a.mutation) ?? 0) < (rank.get(b.mutation) ?? 0));
	return { tints: ordered, shell, particles, light, arc, extraObjects: shell !== undefined ? 1 : 0 };
}

/** Particles alive at once under a plan. */
export function particleCount(plan: MutationLookPlan): number {
	let n = 0;
	for (const p of plan.particles) n += p.count;
	return n;
}
