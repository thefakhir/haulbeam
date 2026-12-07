// Names the server and client agree on for the rare-catch feed (slice 13): remotes, the player
// attributes and the MessagingService topic. The server owns the logic; this file only fixes
// the names.

/** RemoteEvent names (in ReplicatedStorage.Remotes). */
export const FEED_REMOTES = {
	/** Client -> server: (optOut: boolean). Keep the player's name out of the feed, or put it back. */
	setOptOut: "SetFeedOptOut",
	/** Client -> server: (). The player tapped the feed (logs feed_click). */
	click: "FeedClick",
} as const;

/**
 * Server -> client: (allowed: boolean, lines: Array<FeedLine>). The whole feed, newest first.
 * allowed is false (and lines empty) while the player's policy check is pending or says no, or
 * the feed's flag is off; the client then hides the feed.
 */
export const FEED_UPDATE_EVENT = "RareFeedUpdate";

/** Player attributes the server keeps up to date. */
export const FEED_ATTR = {
	/** The saved opt-out: true when the player's name is kept out of the feed. */
	optOut: "FeedOptOut",
} as const;

/** MessagingService topic every server publishes feed lines on and listens to. */
export const FEED_TOPIC = "rarefeed";
