// "Beat my time" share links for the Daily Derelict (slice 16b; rules in shared/daily/share).
// - Sender: at a finish, Daily decides what the run may share (shared/daily/share shareOffer:
//   nothing for a Practice Day or a course that is not today's; a time only for a run the board
//   would take, and only the best time the profile saved), keeps it here (setOffer) and sends the
//   same offer with the result, so the buttons show exactly what a link would carry. The results
//   screen asks with DailyShare("today" | "time"). The server checks daily.enabled and PolicyGate
//   contentSharing, writes the launch data {d, t} from that offer (still for today) and opens the
//   share-link sheet (SocialService:PromptLinkSharingAsync). If that call throws or makes no link
//   (InvalidLaunchData), it sends the launch data to the client, which opens the friend-invite
//   prompt with it instead. A refused request is told to the client ("shareRefused"), and the
//   pressed button says why.
// - Joiner: the launch data is read once at join. A link for today or an earlier date drops the
//   first character at the airlock (once per session; respawns go home as usual) and logs
//   share_join{source}. A link for today also shows the friend's time on this player's airlock
//   sign, through SHARE_ATTR.challengeMs, only while their own contentSharing is allowed.
// - ShareAllowed (and the challenge) follow the gate and the flag: unset while the policy check
//   is pending or failed, refreshed when it resolves and every few seconds after.
import { Players, SocialService } from "@rbxts/services";
import { utcDateKey } from "shared/daily/date";
import { DAILY_EVENT_REMOTE } from "shared/daily/contract";
import {
	SHARE_ATTR,
	ShareArrival,
	ShareKind,
	ShareOffer,
	airlockArrivalPose,
	challengeOf,
	encodeShareLaunch,
	launchFor,
	linkSeconds,
	parseShareLaunch,
	shareAllowed,
	shareArrival,
	sharePreview,
} from "shared/daily/share";
import { DailyShare } from "shared/net/remotes";
import { Pose } from "shared/tutorial/layout";
import { launchDataOf } from "../launchData";
import { logShareJoin } from "./Analytics";
import { flag } from "./Flags";
import * as PolicyGate from "./PolicyGate";
import * as Profile from "./Profile";
import { onClientRemote, remoteEvent } from "./RemoteGuard";

/** Seconds between refreshes of every player's ShareAllowed and challenge (flag and rollover). */
const REFRESH_SECONDS = 5;

/** Player -> how they joined through a link, and the date the join was read on. */
const arrivals = new Map<Player, { arrival: ShareArrival; joinedOn: string }>();
/** Players whose first character should still be dropped at the airlock. */
const toPlace = new Set<Player>();
/** Players with a share sheet open now: one at a time. */
const prompting = new Set<Player>();
/** Player -> what their last finish may share (from Daily), until the run ends. */
const offers = new Map<Player, ShareOffer>();

/** Opens the share-link sheet. Replaceable so the smoke test never opens one. */
let promptLink: (player: Player, options: object) => unknown = (player, options) => SocialService.PromptLinkSharingAsync(player, options);

/** Replaces the share-link call (smoke tests only). */
export function setPromptForTests(prompt: (player: Player, options: object) => unknown): void {
	promptLink = prompt;
}

/** Where join launch data comes from. Replaceable so the smoke test can stand in a join. */
let joinData: (player: Player) => unknown = launchDataOf;

/** Replaces the launch data reader (smoke tests only). */
export function setJoinDataForTests(reader: (player: Player) => unknown): void {
	joinData = reader;
}

function today(): string {
	return utcDateKey(os.time());
}

/** True when this player may share now: contentSharing allowed and daily.enabled on. */
export function allowedFor(player: Player): boolean {
	return shareAllowed(PolicyGate.can(player, "contentSharing"), flag("daily.enabled"));
}

/** Sets ShareAllowed and the challenge time from the gate, the flag and today's date. */
export function refresh(player: Player): void {
	// Only a real player still in the game (the smoke test passes plain tables).
	if (!typeIs(player, "Instance") || player.Parent !== Players) return;
	const allowed = allowedFor(player);
	player.SetAttribute(SHARE_ATTR.allowed, allowed ? true : undefined);
	const a = arrivals.get(player);
	const challenge = allowed && a !== undefined && a.joinedOn === today() ? challengeOf(a.arrival) : undefined;
	player.SetAttribute(SHARE_ATTR.challengeMs, challenge);
}

/** Reads a joining player's launch data once; logs share_join for a share link. */
export function readJoin(player: Player): ShareArrival | undefined {
	if (arrivals.has(player)) return arrivals.get(player)!.arrival;
	const launch = parseShareLaunch(joinData(player));
	if (launch === undefined) return undefined;
	const joinedOn = today();
	const arrival = shareArrival(launch, joinedOn);
	if (arrival === undefined) return undefined;
	arrivals.set(player, { arrival, joinedOn });
	toPlace.add(player);
	logShareJoin(player, arrival.source);
	refresh(player);
	return arrival;
}

/**
 * The pose for this character, once: the airlock for a share joiner's first character while
 * daily.enabled is on, else undefined (the dock spawn point).
 */
export function takeArrivalPose(player: Player): Pose | undefined {
	if (!toPlace.has(player)) return undefined;
	toPlace.delete(player);
	return flag("daily.enabled") ? airlockArrivalPose() : undefined;
}

/** Keeps what this player's finish may share (undefined: nothing). Daily calls it at a finish and when a run ends. */
export function setOffer(player: Player, offer: ShareOffer | undefined): void {
	if (offer === undefined) offers.delete(player);
	else offers.set(player, offer);
}

/**
 * Handles DailyShare: checks, writes the launch data and opens the sheet. Returns why it refused,
 * or undefined when the sheet was asked for. The prompt runs in its own thread (it yields).
 */
export function share(player: Player, kind: ShareKind): string | undefined {
	if (!allowedFor(player)) return "not_allowed";
	if (prompting.has(player)) return "busy";
	const r = launchFor(kind, today(), offers.get(player));
	if (!r.ok) return r.reason;
	const data = encodeShareLaunch(r.launch);
	if (data === undefined) return "encode";
	const preview = sharePreview(r.launch);
	prompting.add(player);
	task.spawn(() => {
		const [ok, result] = pcall(() =>
			promptLink(player, {
				LaunchData: data,
				ExpirationSeconds: linkSeconds(os.time()),
				PreviewTitle: preview.title,
				PreviewDescription: preview.description,
			}),
		);
		prompting.delete(player);
		// Success: the sheet showed. PlayerLeft: nobody to prompt. A throw or InvalidLaunchData
		// (or anything unknown) made no link: fall back to the invite prompt.
		if (ok && (result === Enum.PromptLinkSharingResult.Success || result === Enum.PromptLinkSharingResult.PlayerLeft)) {
			print(`[Haulbeam] share link for ${player.UserId}: ${(result as EnumItem).Name}`);
			return;
		}
		const why = ok ? (typeIs(result, "EnumItem") ? result.Name : tostring(result)) : tostring(result);
		warn(`[Haulbeam] share link failed for ${player.UserId}: ${why}; sending the invite prompt`);
		// The friend-invite prompt carries the same launch data; the client opens it.
		if (player.Parent === Players && allowedFor(player)) remoteEvent(DAILY_EVENT_REMOTE)?.FireClient(player, "share", data);
	});
	return undefined;
}

function forget(player: Player): void {
	arrivals.delete(player);
	toPlace.delete(player);
	prompting.delete(player);
	offers.delete(player);
}

export function start(): void {
	onClientRemote(DailyShare, (player, [kind]) => {
		const why = share(player, kind);
		if (why === undefined) return;
		print(`[Haulbeam] share refused for ${player.UserId}: ${why}`);
		// The pressed button says why (it would otherwise just wait and go back to its label).
		if (player.Parent === Players) remoteEvent(DAILY_EVENT_REMOTE)?.FireClient(player, "shareRefused", why);
	});
	// After the profile loads and before the character loads, so the first character can be placed.
	Profile.onLoad((player) => {
		readJoin(player);
		refresh(player);
	});
	PolicyGate.onResolved(refresh);
	Players.PlayerRemoving.Connect(forget);
	task.spawn(() => {
		for (;;) {
			task.wait(REFRESH_SECONDS);
			for (const player of Players.GetPlayers()) refresh(player);
		}
	});
}
