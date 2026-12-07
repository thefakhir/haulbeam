// The client side of the "NAME IN FEED" button (slice 13). The server may drop a SetFeedOptOut
// call (the remote's rate limit, a profile that is not loaded yet, the remote not found yet), and
// a dropped call changes nothing on the server. So the button never trusts its own taps:
// - its label comes only from the saved value the server mirrors to the FeedOptOut attribute,
//   and reads "SAVING" while the player's latest choice is not confirmed;
// - the player's latest choice is kept here and sent again, spaced so the remote's rate limit
//   never drops it, until the saved value matches or a few sends have gone unanswered.
// Pure: the caller passes the saved value and the time, so Lune specs can drive it.

/** Seconds between two sends. SetFeedOptOut allows 1 a second; this stays under it. */
export const OPT_OUT_SEND_SPACING_SECONDS = 1.25;
/** Sends of one choice before the button gives up and shows the saved value again. */
export const OPT_OUT_MAX_SENDS = 4;

export type OptOutLabel = "on" | "off" | "saving";

export class OptOutToggle {
	/** The player's latest choice while it may not be saved yet. */
	private wanted: boolean | undefined;
	private sends = 0;
	private lastSend: number | undefined;

	/**
	 * A tap on the button. `saved` is the server's value (the attribute). Returns the value to
	 * send now, or undefined when the last send was too recent: update() sends it later.
	 */
	tap(saved: boolean, now: number): boolean | undefined {
		this.wanted = !(this.wanted ?? saved);
		this.sends = 0;
		return this.update(saved, now);
	}

	/**
	 * Call often (a few times a second) and whenever the saved value changes. Returns a value to
	 * send now, or undefined. Clears the choice once the saved value has matched it for a full
	 * spacing (so a late answer to an earlier send is caught too), or after OPT_OUT_MAX_SENDS.
	 */
	update(saved: boolean, now: number): boolean | undefined {
		const wanted = this.wanted;
		if (wanted === undefined) return undefined;
		const spaced = this.lastSend === undefined || now - this.lastSend >= OPT_OUT_SEND_SPACING_SECONDS;
		if (!spaced) return undefined;
		if (saved === wanted) {
			this.wanted = undefined;
			return undefined;
		}
		if (this.sends >= OPT_OUT_MAX_SENDS) {
			this.wanted = undefined;
			return undefined;
		}
		this.sends += 1;
		this.lastSend = now;
		return wanted;
	}

	/**
	 * What the button says: "saving" from a tap until the saved value has matched the choice for
	 * a full spacing, then the saved value. The attribute lags the server by a round trip, so a
	 * match seen any sooner may be the old value; this way the label never says "off" while the
	 * server still sends the name.
	 */
	label(saved: boolean): OptOutLabel {
		if (this.wanted !== undefined) return "saving";
		return saved ? "off" : "on";
	}
}
