// Client adapter for the Daily Derelict remotes (shared/daily/contract). Sends are dropped with
// one warning until the remotes exist, so the client never blocks on them.
import { ReplicatedStorage } from "@rbxts/services";
import { DAILY_CELL_REMOTE, DAILY_EVENT_REMOTE, DAILY_SHARE_REMOTE, DailyEventKind, DailyIntent } from "shared/daily/contract";
import { ShareKind } from "shared/daily/share";
import { REMOTES_FOLDER } from "shared/tow/contract";

export interface DailyNet {
	readonly send: (kind: DailyIntent, x: number, y: number) => void;
	readonly onEvent: (handler: (kind: DailyEventKind, payload: unknown) => void) => void;
	/** Asks the server for a share link (slice 16b). Dropped until the remote exists. */
	readonly share: (kind: ShareKind) => void;
}

const EVENT_KINDS = new Set<string>(["start", "state", "finish", "board", "ended", "share", "shareRefused", "entering", "refused"]);

const WAIT_SECONDS = 30;

export function createDailyNet(): DailyNet {
	let cell: RemoteEvent | undefined;
	let shareRemote: RemoteEvent | undefined;
	let warned = false;
	const handlers = new Array<(kind: DailyEventKind, payload: unknown) => void>();
	task.spawn(() => {
		const folder = ReplicatedStorage.WaitForChild(REMOTES_FOLDER, WAIT_SECONDS);
		if (folder === undefined) return;
		const c = folder.WaitForChild(DAILY_CELL_REMOTE, WAIT_SECONDS);
		if (c !== undefined && c.IsA("RemoteEvent")) cell = c;
		const s = folder.WaitForChild(DAILY_SHARE_REMOTE, WAIT_SECONDS);
		if (s !== undefined && s.IsA("RemoteEvent")) shareRemote = s;
		const e = folder.WaitForChild(DAILY_EVENT_REMOTE, WAIT_SECONDS);
		if (e !== undefined && e.IsA("RemoteEvent")) {
			e.OnClientEvent.Connect((kind: unknown, payload: unknown) => {
				if (!typeIs(kind, "string") || !EVENT_KINDS.has(kind)) return;
				for (const h of handlers) h(kind as DailyEventKind, payload);
			});
		}
	});
	return {
		send: (kind, x, y) => {
			if (cell === undefined) {
				if (!warned) warn("[Haulbeam] DailyCell is not available yet; intent dropped");
				warned = true;
				return;
			}
			cell.FireServer(kind, x, y);
		},
		onEvent: (handler) => {
			handlers.push(handler);
		},
		share: (kind) => {
			shareRemote?.FireServer(kind);
		},
	};
}
