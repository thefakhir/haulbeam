// Names the server and client agree on for the weather (slice 6). The weather is computed on
// both sides from the clock; these attributes are a mirror for the smoke test and debugging.

/** Attributes on Workspace, set by the server's Weather service once a second. */
export const WEATHER_ATTR = {
	/** The weather in force ("clear" between windows). */
	id: "WeatherId",
	/** Unix time the current weather window ends; 0 while Clear. */
	endsAt: "WeatherEndsAt",
} as const;

/** Attribute on a docked bot Model: its mutation ids, comma-separated ("" for none). */
export const BOT_MUTATIONS_ATTR = "Mutations";
