// A source of unique ids (bot uids, session nonces). The server uses HttpService GUIDs
// (src/server/ids.ts); specs use a counter, so results are deterministic.
// Pure: no Roblox services.

export interface IdSource {
	next(): string;
}

/** Deterministic ids for specs and smoke checks: "<prefix>1", "<prefix>2", ... */
export class CountingIds implements IdSource {
	private n = 0;
	constructor(private readonly prefix = "id") {}
	next(): string {
		this.n += 1;
		return `${this.prefix}${this.n}`;
	}
}
