// Client adapter for the rare-catch feed remotes (SetFeedOptOut, FeedClick, RareFeedUpdate).
// Like fleetNet, the remotes are looked up in the background and a send before they exist is
// dropped.
import { ReplicatedStorage } from "@rbxts/services";
import { FEED_REMOTES, FEED_UPDATE_EVENT } from "shared/feed/contract";
import { FeedLine, parseFeedLines } from "shared/feed/feed";
import { REMOTES_FOLDER } from "shared/tow/contract";

export interface FeedNet {
	readonly setOptOut: (optOut: boolean) => void;
	readonly click: () => void;
	/** Calls handler with every feed update (and the last one, if any): allowed false means hide the feed. */
	readonly onUpdate: (handler: (allowed: boolean, lines: ReadonlyArray<FeedLine>) => void) => void;
}

export function createFeedNet(): FeedNet {
	const remotes = new Map<string, RemoteEvent>();
	const handlers = new Array<(allowed: boolean, lines: ReadonlyArray<FeedLine>) => void>();
	/** The last update, replayed to a handler added after it arrived. */
	let last: { allowed: boolean; lines: ReadonlyArray<FeedLine> } | undefined;
	task.spawn(() => {
		const folder = ReplicatedStorage.WaitForChild(REMOTES_FOLDER, 30);
		if (!folder) return;
		for (const [, name] of pairs(FEED_REMOTES)) {
			const remote = folder.WaitForChild(name, 30);
			if (remote && remote.IsA("RemoteEvent")) remotes.set(name, remote);
		}
		const update = folder.WaitForChild(FEED_UPDATE_EVENT, 30);
		if (update && update.IsA("RemoteEvent")) {
			update.OnClientEvent.Connect((allowed: unknown, lines: unknown) => {
				// Anything but a plain true hides the feed (fail closed).
				const show = allowed === true;
				const parsed = show ? parseFeedLines(lines) : [];
				last = { allowed: show, lines: parsed };
				for (const handler of handlers) handler(show, parsed);
			});
		}
	});
	return {
		setOptOut: (optOut) => remotes.get(FEED_REMOTES.setOptOut)?.FireServer(optOut),
		click: () => remotes.get(FEED_REMOTES.click)?.FireServer(),
		onUpdate: (handler) => {
			handlers.push(handler);
			if (last) handler(last.allowed, last.lines);
		},
	};
}
