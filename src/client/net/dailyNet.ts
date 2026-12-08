// Client adapter for the Daily Derelict remotes (shared/daily/contract). Sends are dropped with
// one warning until the remotes exist, so the client never blocks on them.
import { ReplicatedStorage } from "@rbxts/services";
import { DAILY_CELL_REMOTE, DAILY_EVENT_REMOTE, DailyEventKind, DailyIntent } from "shared/daily/contract";
import { REMOTES_FOLDER } from "shared/tow/contract";

export interface DailyNet {
	readonly send: (kind: DailyIntent, x: number, y: number) => void;
	readonly onEvent: (handler: (kind: DailyEventKind, payload: unknown) => void) => void;
}

const WAIT_SECONDS = 30;

export function createDailyNet(): DailyNet {
	let cell: RemoteEvent | undefined;
	let warned = false;
	const handlers = new Array<(kind: DailyEventKind, payload: unknown) => void>();
	task.spawn(() => {
		const folder = ReplicatedStorage.WaitForChild(REMOTES_FOLDER, WAIT_SECONDS);
		if (folder === undefined) return;
		const c = folder.WaitForChild(DAILY_CELL_REMOTE, WAIT_SECONDS);
		if (c !== undefined && c.IsA("RemoteEvent")) cell = c;
		const e = folder.WaitForChild(DAILY_EVENT_REMOTE, WAIT_SECONDS);
		if (e !== undefined && e.IsA("RemoteEvent")) {
			e.OnClientEvent.Connect((kind: unknown, payload: unknown) => {
				if (kind !== "start" && kind !== "state" && kind !== "finish" && kind !== "ended") return;
				for (const h of handlers) h(kind, payload);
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
	};
}
