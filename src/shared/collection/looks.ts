// How rarity shows on a bot in the world (bible 2.7): eye glow, the Epic shell, the Legendary
// pulse and PointLight. Pure plans plus the per-client pulse budget; the client applies them to
// the bot model that slice 2's BotBuilder makes. Pure: no Roblox services.
import { RARITY_SETTINGS, RarityId } from "shared/content/generatedCollection";
import { rarityOf } from "./catalog";

export interface RarityLookPlan {
	readonly colorHex: string;
	/** Multiplier on the Glow slot's brightness. */
	readonly eyeBrightness: number;
	/** Opacity of the one see-through shell in the rarity colour; undefined = no shell. */
	readonly shellOpacity?: number;
	/** Glow pulse period in seconds; undefined = no pulse. Needs a PulseBudget slot. */
	readonly pulseSeconds?: number;
	/** A PointLight in the rarity colour. Always false in Lite mode. */
	readonly pointLight: boolean;
}

export function rarityLookPlan(rarity: RarityId, lite: boolean): RarityLookPlan {
	const r = rarityOf(rarity);
	return {
		colorHex: r.colorHex,
		eyeBrightness: r.look.eyeBrightness,
		shellOpacity: r.look.shell ? RARITY_SETTINGS.epicShellOpacity : undefined,
		pulseSeconds: r.look.pulse ? RARITY_SETTINGS.legendaryPulseSeconds : undefined,
		pointLight: r.look.pointLight && !lite,
	};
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
 * Pulse tweens running at once on one client, capped (PLAN 1.10: 40 per client). A bot whose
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
