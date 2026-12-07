// How rarity shows on a bot in the world (bible 2.7; numbers in content/rarities.json5, which
// match art/design/rarity-looks.json): the eye glow tint, the Epic shell, the Legendary pulse and
// PointLight. The same meshes for every tier: no extra mesh, no texture. Pure plans plus the
// per-client pulse budget; the server sets the glow colour, and each client adds the shell, pulse
// and light (they depend on that client's Lite mode). Pure: no Roblox services.
import { RARITY_SETTINGS, RarityId } from "shared/content/generatedCollection";
import { rarityOf } from "./catalog";

/** Most objects one bot may use, its rarity look included (the 12-object budget). */
export const MAX_BOT_OBJECTS = 12;

export interface RarityLookPlan {
	/** The tier colour. */
	readonly colorHex: string;
	/** The Glow colour: the tier colour lerped toward white by glowLerpToWhite. */
	readonly glowHex: string;
	readonly glowLerpToWhite: number;
	/** The Epic shell: opacity and scale of one copy of the bot's largest Primary part. Undefined = none. */
	readonly shell?: { readonly opacity: number; readonly scale: number };
	/**
	 * The Legendary pulse: the glow lerps from the bare tier colour (lowLerp 0) up to peakLerp and
	 * back, once per periodSeconds. Needs a budget slot; without one the glow holds at glowHex.
	 */
	readonly pulse?: { readonly periodSeconds: number; readonly lowLerp: number; readonly peakLerp: number };
	/** The Legendary PointLight. Undefined in Lite mode. */
	readonly pointLight?: {
		readonly brightness: number;
		readonly brightnessLow: number;
		readonly rangePerHeight: number;
	};
}

function channel(hex: string, i: number): number {
	return tonumber(hex.sub(2 + i * 2, 3 + i * 2), 16) ?? 0;
}

/** Lerps a #RRGGBB colour toward white by t (0..1), per sRGB channel, rounded to a whole byte. */
export function lerpToWhite(hex: string, t: number): string {
	const k = math.clamp(t, 0, 1);
	const out = new Array<number>();
	for (let i = 0; i < 3; i++) {
		const c = channel(hex, i);
		out.push(math.floor(c + (255 - c) * k + 0.5));
	}
	return string.format("#%02X%02X%02X", out[0], out[1], out[2]);
}

/**
 * The look of a tier. In Lite mode the shell and the PointLight are dropped and the glow holds
 * still (no pulse); the glow colour itself is the same in both modes.
 */
export function rarityLookPlan(rarity: RarityId, lite: boolean): RarityLookPlan {
	const r = rarityOf(rarity);
	const lerp = r.look.glowLerpToWhite;
	return {
		colorHex: r.colorHex,
		glowHex: lerpToWhite(r.colorHex, lerp),
		glowLerpToWhite: lerp,
		shell:
			r.look.shell && !lite
				? { opacity: RARITY_SETTINGS.epicShellOpacity, scale: RARITY_SETTINGS.epicShellScale }
				: undefined,
		pulse:
			r.look.pulse && !lite
				? {
						periodSeconds: RARITY_SETTINGS.legendaryPulseSeconds,
						lowLerp: 0,
						peakLerp: RARITY_SETTINGS.legendaryPulseLerpToWhite,
					}
				: undefined,
		pointLight:
			r.look.pointLight && !lite
				? {
						brightness: RARITY_SETTINGS.legendaryLightBrightness,
						brightnessLow: RARITY_SETTINGS.legendaryLightBrightnessLow,
						rangePerHeight: RARITY_SETTINGS.legendaryLightRangePerHeight,
					}
				: undefined,
	};
}

/**
 * Objects the rarity look adds to a bot with `primaryParts` Primary-slot parts: one shell copy of
 * the largest Primary part for a tier with a shell (counted as if Lite were off, the worst case).
 * The PointLight is not a part and does not count.
 */
export function lookExtraObjects(rarity: RarityId, primaryParts: number): number {
	return rarityOf(rarity).look.shell && primaryParts > 0 ? 1 : 0;
}

/** SEAM: Lite mode (slice 1b's Settings and slice 2's FPS auto-detect own the real value). */
export interface LiteModeSource {
	isLite(): boolean;
}
export const LITE_OFF: LiteModeSource = {
	isLite() {
		return false;
	},
};

/**
 * Pulse tweens running at once on one client, capped (40 per client by content). A bot whose
 * pulse is refused shows a steady glow instead. One budget per client, shared by every pulse
 * (rarity now, mutation pulses in slice 6).
 */
export class PulseBudget {
	private used = 0;

	constructor(readonly limit: number = RARITY_SETTINGS.pulseBudgetPerClient) {}

	/** Takes a slot; false when the budget is spent. */
	tryAcquire(): boolean {
		if (this.used >= this.limit) return false;
		this.used += 1;
		return true;
	}

	/** Gives a slot back. Extra releases are ignored. */
	release(): void {
		if (this.used > 0) this.used -= 1;
	}

	inUse(): number {
		return this.used;
	}
}
