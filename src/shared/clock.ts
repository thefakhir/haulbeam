// A source of time in seconds. The server uses Workspace:GetServerTimeNow(), so drift paths
// line up with what clients draw; specs use a fake clock they can move by hand.
// Pure: no Roblox services, so Lune specs can use it.

export interface Clock {
	/** Current time in seconds. Never goes backwards. */
	now(): number;
}
