// Names the Registry's server and client share (slice 7): player attributes, remotes, the
// terminal and the dock banner. Pure: no Roblox services.

/** Player attributes the server sets from the profile; the client reads them. */
export const REGISTRY_ATTR = {
	/** shared/registry/book encodeBook: models seen, with their size and variant masks. */
	book: "HbRegistry",
	/** Owned cosmetic ids, comma separated. */
	owned: "HbCosmetics",
	/** The beam colour worn ("" for the default cyan). */
	beam: "HbBeamCosmetic",
	/** The dock banner worn ("" for none). */
	banner: "HbBannerCosmetic",
	/** The dock theme worn ("" for the default look). Slice 11a: the shop's dock themes. */
	dock: "HbDockCosmetic",
} as const;

export const REGISTRY_REMOTES = {
	/** Client -> server: EquipCosmetic(slot, id | ""). */
	equip: "EquipCosmetic",
	/** Client -> server: RegistryOpened(). Logs funnel step 8 once per session. */
	opened: "RegistryOpened",
	/** Server -> client: RegistryReward(cosmeticId). A reward was just unlocked. */
	reward: "RegistryReward",
} as const;

/** The Registry terminal on the dock (the dock_registry_console mesh or its fallback). */
export const REGISTRY_TERMINAL = "RegistryTerminal";
/** The ProximityPrompt on the terminal; the client opens the Registry when it triggers. */
export const REGISTRY_PROMPT = "RegistryPrompt";

/** The banner model on a dock plot, and the tag the client uses to find banners for Lite mode. */
export const DOCK_BANNER = "RegistryBanner";
export const DOCK_BANNER_TAG = "HaulbeamDockBanner";
/** Chevron scroll speed of the banner strip, in texture lengths per second. 0 in Lite. */
export const BANNER_SCROLL_SPEED = 0.6;
