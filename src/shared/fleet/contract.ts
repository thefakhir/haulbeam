// Names the server and client agree on for docks, bots, fleet remotes and player attributes.
// The server owns the logic; this file only fixes the names.
//
// Docks live in Workspace.HaulbeamDocks, one Model per plot ("Plot1".."Plot8"). A plot holds
// its deck, its pads (each with a Glow ring) and a Bots folder with one Model per bot on a pad.

export const DOCKS_FOLDER = "HaulbeamDocks";
export const PLOT_BOTS_FOLDER = "Bots";
export const PLOT_DECK = "Deck";

export function plotName(index: number): string {
	return `Plot${index + 1}`;
}

/** Attributes on a plot Model. */
export const PLOT_ATTR = {
	/** UserId of the owner, or 0 when free. */
	owner: "Owner",
} as const;

/** Attributes on a bot Model. */
export const BOT_ATTR = {
	uid: "BotUid",
	model: "BotModel",
	rarity: "Rarity",
	/** The bot's variant id (standard, chrome, inverted, prototype). */
	variant: "Variant",
	/** Server time (GetServerTimeNow) of the reboot; the client plays the reveal if it is recent. */
	rebootAt: "RebootAt",
	/** The pad index (0-based) the bot sits on. */
	pad: "Pad",
	/** Where the bot's template came from: "asset-loader" (the uploaded mesh) or "primitive". */
	source: "TemplateSource",
	/** The bot's income on its pad in basis points of Scrap per second, for the evict dialog. */
	rateBp: "RateBp",
	/** True for a soulbound bot (an Echo bot): the evict dialog asks a second time. */
	bound: "Bound",
	/**
	 * How many BaseParts the bot was built with. With streaming on, a bot's parts can reach the
	 * client one by one; the client waits for this many before it reads the part list.
	 */
	partCount: "PartCount",
} as const;

/** Attribute on each bot part: its material slot (primary, secondary, trim, glow, glass). */
export const PART_SLOT_ATTR = "Slot";
/** Attribute on each bot part: reboot reveal order (lower snaps in first). */
export const PART_REVEAL_ATTR = "RevealOrder";

/** Player attributes the server keeps up to date for the HUD. */
export const PLAYER_ATTR = {
	scrap: "Scrap",
	beamPower: "BeamPower",
	/** Offline Scrap waiting on the claim screen; 0 when there is nothing to claim. */
	offlinePending: "OfflinePending",
	/** Seconds the player was away when the pending amount was computed. */
	offlineSeconds: "OfflineSeconds",
	/** Dock rate in Scrap per second (may be fractional). */
	rate: "ScrapRate",
	/** The saved Lite setting: "auto", "on" or "off". */
	lite: "Lite",
	/** The saved "Fade bots that block the view" setting (true unless turned off). */
	fadeBots: "FadeBots",
	/** True while the economy remotes are frozen for this player. */
	frozen: "EconomyFrozen",
	/** 0-based index of the player's dock plot. */
	plot: "Plot",
	/** True once the profile has loaded. */
	profileLoaded: "ProfileLoaded",
} as const;

/** RemoteEvent names added by slice 2 (in ReplicatedStorage.Remotes). */
export const FLEET_REMOTES = {
	/** Client -> server: (). Claim the offline income shown on the claim screen. */
	claimOffline: "ClaimOffline",
	/** Client -> server: (mode: "auto" | "on" | "off"). Save the Lite setting. */
	setLite: "SetLite",
	/** Client -> server: (fpsBucket: string, device: string). The perf_bucket report. */
	perfReport: "PerfReport",
	/** Client -> server: (on: boolean). Save the "Fade bots that block the view" setting. */
	setFadeBots: "SetFadeBots",
	/** Client -> server: (botUid: string). Evict the bot from its dock pad (it is destroyed). */
	evict: "EvictBot",
} as const;

/** Server -> client: (ok: boolean, uid: string, reason: string). The answer to EvictBot. */
export const EVICT_RESULT_EVENT = "EvictResult";

/** Longest bot uid the remotes accept: a GUID is 36 characters (38 with braces). */
export const BOT_UID_MAX_LENGTH = 40;

/** A bot uid as the server issues them: a GUID, letters, digits and dashes. */
export function isBotUid(value: unknown): value is string {
	return (
		typeIs(value, "string") &&
		value.size() >= 1 &&
		value.size() <= BOT_UID_MAX_LENGTH &&
		string.match(value, "^[%w%-]+$")[0] !== undefined
	);
}
