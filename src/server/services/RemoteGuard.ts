// Creates the remotes in ReplicatedStorage and wires every client remote through the guard:
// rate limit (silent drop), preconditions, payload parser (malformed counts as a strike, too
// many strikes kicks), then the handler inside pcall.
import { Players, ReplicatedStorage } from "@rbxts/services";
import { RemoteGuardState } from "shared/net/guard";
import { CLIENT_REMOTES, ClientRemoteSpec, Precondition, SERVER_EVENT_NAMES } from "shared/net/remotes";
import { ATTR_READY, REMOTES_FOLDER, TOW_REMOTES, TowEventKind } from "shared/tow/contract";
import { serverClock } from "../serverClock";
import { logRemoteReject } from "./Analytics";

const KICK_MESSAGE = "Disconnected. Please rejoin.";

const guard = new RemoteGuardState(serverClock);
const events = new Map<string, RemoteEvent>();

function folder(): Folder {
	const existing = ReplicatedStorage.FindFirstChild(REMOTES_FOLDER);
	if (existing && existing.IsA("Folder")) return existing;
	const f = new Instance("Folder");
	f.Name = REMOTES_FOLDER;
	f.Parent = ReplicatedStorage;
	return f;
}

/** Creates every RemoteEvent. Called once by Boot before any player is let in. */
export function createRemotes(): void {
	const parent = folder();
	const names = new Array<string>();
	for (const spec of CLIENT_REMOTES) names.push(spec.name);
	for (const name of SERVER_EVENT_NAMES) names.push(name);
	for (const name of names) {
		const ev = new Instance("RemoteEvent");
		ev.Name = name;
		ev.Parent = parent;
		events.set(name, ev);
	}
	Players.PlayerRemoving.Connect((player) => guard.forget(player.UserId));
}

function characterAlive(player: Player): boolean {
	const humanoid = player.Character?.FindFirstChildOfClass("Humanoid");
	return humanoid !== undefined && humanoid.Health > 0;
}

function meets(player: Player, condition: Precondition): boolean {
	switch (condition) {
		case "ready":
			return player.GetAttribute(ATTR_READY) === true;
		case "characterAlive":
			return characterAlive(player);
	}
}

/** Connects a handler to a client remote, behind the guard. */
export function onClientRemote<A extends ReadonlyArray<unknown>>(
	spec: ClientRemoteSpec<A>,
	handler: (player: Player, args: A) => void,
): void {
	const ev = events.get(spec.name);
	if (!ev) error(`remote ${spec.name} was not created; call createRemotes first`);
	ev.OnServerEvent.Connect((player, ...args: Array<unknown>) => {
		const result = guard.check(player.UserId, spec, args);
		if (result.verdict === "drop") return;
		if (result.verdict === "kick") {
			logRemoteReject(player, spec.name);
			player.Kick(KICK_MESSAGE);
			return;
		}
		if (result.verdict === "reject") {
			logRemoteReject(player, spec.name);
			return;
		}
		for (const condition of spec.preconditions) {
			if (!meets(player, condition)) {
				logRemoteReject(player, spec.name);
				return;
			}
		}
		const [ok, err] = pcall(() => handler(player, result.args));
		if (!ok) {
			warn(`[Haulbeam] ${spec.name} handler failed: ${tostring(err)}`);
		}
	});
}

/** Tells one player what happened to their tow (shared/tow/contract TowEventKind). */
export function fireTowEvent(player: Player, kind: TowEventKind, wreckId: string): void {
	events.get(TOW_REMOTES.towEvent)?.FireClient(player, kind, wreckId);
}
