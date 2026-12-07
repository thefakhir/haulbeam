// Feature flags and live config. flag(name) is the content/flags.json5 default unless the live
// config (Config_v1/flags, written by scripts/ops-config.sh) overrides it. start() reads the live
// config in its own thread at boot, then every 5 minutes, and sooner after a "flags"
// MessagingService bump (shared/liveconfig/state). After each applied read it:
//   - lifts freezes the unfreeze list names for players on this server (and Profile.onLoad does
//     the same for players who join later);
//   - starts or cancels the self-retire when minContentVersion is above this build's
//     CONTENT_VERSION (warn for 2 minutes through a Workspace attribute, then kick everyone).
// Fail safe: until the first good read, and whenever a read fails, the last good config stays
// (the content defaults at first). No read ever blocks a join.
import { DataStoreService, MessagingService, Players, Workspace } from "@rbxts/services";
import { FlagName } from "shared/content/generated";
import {
	CONFIG_BUMP_TOPIC,
	CONFIG_KEY,
	CONFIG_STORE,
	LiveConfig,
	flagValue,
	unfreezeTicketFor,
} from "shared/liveconfig/config";
import { ATTR_RETIRE_AT } from "shared/liveconfig/contract";
import { RETIRE_MESSAGE, RetireTimer } from "shared/liveconfig/retire";
import { LiveConfigState, ReadOutcome } from "shared/liveconfig/state";
import { CONTENT_VERSION } from "shared/version";
import { serverClock } from "../serverClock";
import * as Profile from "./Profile";

/** How often the loop checks whether a read or the retire kick is due, in seconds. */
const LOOP_SECONDS = 1;

const state = new LiveConfigState(serverClock);
const retire = new RetireTimer(CONTENT_VERSION);
let started = false;

export function flag(name: FlagName): boolean {
	return flagValue(state.config(), name);
}

/** The current live config (the defaults until the first good read). */
export function liveConfig(): LiveConfig {
	return state.config();
}

/** Whether this server has retired (the warning ran out); new players are refused then. */
export function refusesJoins(): boolean {
	return retire.refusesJoins();
}

function readStore(): ReadOutcome {
	const [ok, result] = pcall(() => DataStoreService.GetDataStore(CONFIG_STORE).GetAsync(CONFIG_KEY)[0]);
	if (!ok) return { kind: "error", message: tostring(result) };
	return result === undefined ? { kind: "absent" } : { kind: "value", raw: result };
}

/** Lifts this player's freeze if the live config holds a new ticket for them. */
export function applyUnfreeze(player: Player): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	const data = session.data();
	const ticket = unfreezeTicketFor(state.config(), player.UserId, session.frozen(), data.unfreezeTicket);
	if (ticket === undefined) return;
	if (session.unfreeze(ticket)) {
		print(`[Haulbeam] live config: unfroze ${player.UserId} (ticket ${ticket})`);
		Profile.publishAttributes(player);
	}
}

function kickAll(): void {
	for (const player of Players.GetPlayers()) player.Kick(RETIRE_MESSAGE);
}

function onApplied(config: LiveConfig): void {
	for (const player of Players.GetPlayers()) applyUnfreeze(player);
	const change = retire.onConfig(config.minContentVersion, serverClock.now());
	if (change === "started") {
		warn(
			`[Haulbeam] live config: content ${CONTENT_VERSION} is below minContentVersion ${config.minContentVersion}; retiring this server`,
		);
		Workspace.SetAttribute(ATTR_RETIRE_AT, retire.kickAt());
	} else if (change === "cancelled") {
		print("[Haulbeam] live config: minContentVersion lowered; retire cancelled");
		Workspace.SetAttribute(ATTR_RETIRE_AT, undefined);
	}
}

function step(): void {
	const result = state.poll(readStore);
	if (result !== undefined) {
		if (result.kind === "applied") {
			for (const w of result.warnings) warn(`[Haulbeam] live config: ${w}`);
			onApplied(result.config);
		} else {
			warn(`[Haulbeam] live config: keeping the last good config (${result.reason})`);
		}
	}
	if (retire.tick(serverClock.now())) {
		Workspace.SetAttribute(ATTR_RETIRE_AT, undefined);
		kickAll();
	}
}

function subscribeBump(): void {
	const [ok, err] = pcall(() =>
		MessagingService.SubscribeAsync(CONFIG_BUMP_TOPIC, () => state.requestBump()),
	);
	if (!ok) warn(`[Haulbeam] live config: could not subscribe to "${CONFIG_BUMP_TOPIC}": ${tostring(err)}`);
}

export function start(): void {
	if (started) return;
	started = true;
	Profile.onLoad((player) => applyUnfreeze(player));
	task.spawn(subscribeBump);
	task.spawn(() => {
		for (;;) {
			const [ok, err] = pcall(step);
			if (!ok) warn(`[Haulbeam] live config step failed: ${tostring(err)}`);
			task.wait(LOOP_SECONDS);
		}
	});
}
