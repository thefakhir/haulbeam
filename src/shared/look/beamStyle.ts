// The tow beam's look (bible 2.3 and 4.3; plan 1.10): colours, widths, the scrolling chevrons, the
// strain colours and the motes, with the Lite form. Pure data; BeamFx (client) applies it.
// Slice 3 passes the tow's tension (shared/tow/tension): amber from tow.strainTension, red above
// tow.overloadTension with the halo and the emitter's prongs flickering (the warning before the
// overload drop). Lite keeps the colours but drops the jitter and the flicker.
import { TOW } from "shared/content/generated";

export const BEAM_HEX = {
	core: "#E8FEFF",
	main: "#3FF0FF",
	glow: "#18B8D8",
	deep: "#0A6F80",
	strain: "#FFB02E",
	overload: "#FF4A5C",
} as const;

/** Bible 4.3: chevrons scroll toward the player at 2 tiles per second. */
export const CHEVRON_TILES_PER_SECOND = 2;
/** Plan 1.10: at most 30 motes per second in the beam, none in Lite. */
export const MAX_MOTES_PER_SECOND = 30;
/** Tension from which the beam turns amber, and above which it turns red (bible 4.3; content/tow.json5). */
export const STRAIN_FROM = TOW.strainTension;
export const OVERLOAD_ABOVE = TOW.overloadTension;

export interface BeamStyle {
	readonly coreHex: string;
	readonly mainHex: string;
	readonly haloHex: string;
	/** Width at the emitter and at the wreck, in studs (main ribbon). */
	readonly widthEmitter: number;
	readonly widthWreck: number;
	readonly haloScale: number;
	readonly coreScale: number;
	/** Bible: halo at 40% opacity. */
	readonly haloTransparency: number;
	/** Studs per chevron tile along the beam. */
	readonly chevronTileStuds: number;
	/**
	 * Roblox Beam.TextureSpeed for the chevrons. The texture runs from Attachment0 (the emitter)
	 * to Attachment1 (the wreck); a negative speed moves it toward the emitter, the player.
	 */
	readonly textureSpeed: number;
	readonly motesPerSecond: number;
	/** Width jitter as a share (bible: +-15% when strained); 0 when calm and in Lite. */
	readonly widthJitter: number;
	/** Above overload the halo and the emitter's prongs flicker; never in Lite. */
	readonly flicker: boolean;
}

/** The beam's calm colours: the bible cyan, or a Registry beam colour the player wears (slice 7). */
export interface CalmBeamColours {
	readonly mainHex: string;
	readonly glowHex: string;
}

export const DEFAULT_CALM: CalmBeamColours = { mainHex: BEAM_HEX.main, glowHex: BEAM_HEX.glow };

/**
 * The beam's look at a tension. `calm` replaces the main and halo colours while the beam is slack
 * or pulling normally; strain amber and overload red always win, so the warning still reads.
 */
export function beamStyle(tension: number, lite: boolean, calm: CalmBeamColours = DEFAULT_CALM): BeamStyle {
	let main: string = calm.mainHex;
	let halo: string = calm.glowHex;
	let jitter = 0;
	const overloaded = tension > OVERLOAD_ABOVE;
	if (overloaded) {
		main = BEAM_HEX.overload;
		halo = BEAM_HEX.overload;
		jitter = 0.15;
	} else if (tension >= STRAIN_FROM) {
		main = BEAM_HEX.strain;
		halo = BEAM_HEX.strain;
		jitter = 0.15;
	}
	const chevronTileStuds = 2;
	return {
		coreHex: BEAM_HEX.core,
		mainHex: main,
		haloHex: halo,
		widthEmitter: 1.2,
		widthWreck: 0.8,
		haloScale: 2.5,
		coreScale: 0.3,
		haloTransparency: 0.6,
		chevronTileStuds,
		// TextureSpeed is in texture lengths per second: 2 tiles per second toward the player.
		textureSpeed: -CHEVRON_TILES_PER_SECOND,
		motesPerSecond: lite ? 0 : MAX_MOTES_PER_SECOND,
		widthJitter: lite ? 0 : jitter,
		flicker: overloaded && !lite,
	};
}
