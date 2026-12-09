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
// - Joiner: the launch data is read once, when the profile loads (share_join{source} for a link
//   dated today or earlier). The first character spawns at the dock as usual. Once the player is
//   Ready (profile and character), the server waits (bounded) for the policy check, and for the
//   first live config read while daily.enabled is still its default (off), and then puts a
//   joiner with today's link straight into today's run through Daily.enter, whatever their
//   airlock says, a brand-new player too: that is what the link's button promises. The date is
//   always the server's. A link for another day, daily.enabled off, contentSharing not allowed
//   (or no answer), or an entry Daily refuses leaves them in the normal flow at their dock, and
//   SHARE_ATTR.joinNotice tells the client why (a toast). Tried once per session. A link for
//   today also shows the friend's time on this player's airlock sign, through
//   SHARE_ATTR.challengeMs, only while their own contentSharing is allowed.
// - ShareAllowed (and the challenge) follow the gate and the flag: unset while the policy check
//   is pending or failed, refreshed when it resolves and every few seconds after.
import { Players, SocialService } from "@rbxts/services";
import { utcDateKey } from "shared/daily/date";
import { DAILY_EVENT_REMOTE } from "shared/daily/contract";
import {
	PolicyAnswer,
	SHARE_ATTR,
	ShareArrival,
	ShareEntryRefusal,
	ShareKind,
	ShareOffer,
	challengeOf,
	encodeShareLaunch,
	launchFor,
	linkSeconds,
	parseShareLaunch,
	shareAllowed,
	shareArrival,
	shareEntry,
	shareEntryWaits,
	sharePreview,
} from "shared/daily/share";
import { DailyShare } from "shared/net/remotes";
import { launchDataOf } from "../launchData";
import { logShareJoin } from "./Analytics";
import * as Flags from "./Flags";
import * as PolicyGate from "./PolicyGate";
import * as Profile from "./Profile";
import { onClientRemote, remoteEvent } from "./RemoteGuard";

/** Seconds between refreshes of every player's ShareAllowed and challenge (flag and rollover). */
const REFRESH_SECONDS = 5;

/** Player -> how they joined through a link, and the date the join was read on. */
const arrivals = new Map<Player, { arrival: ShareArrival; joinedOn: string }>();
/**
 * Longest wait, after Ready, for the policy check and the first live config read before a share
 * joiner's entry is decided.
 */
const ENTRY_WAIT_SECONDS = 20;

/** A share-link join, read once: arrival undefined when the link was dated after the join day. */
interface ShareJoin {
	readonly arrival: ShareArrival | undefined;
	readonly joinedOn: string;
	/** True once the entry has been tried (once per session). */
	tried: boolean;
}

/** Player -> the share-link join read from their launch data (absent: no share link). */
const joins = new Map<Player, ShareJoin>();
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

/** Puts a player into today's run (Daily registers it: Daily imports this module). Returns why not. */
let enterRun: ((player: Player) => string | undefined) | undefined;

/** Registers the run entry (Daily.start). */
export function setEnterRun(enter: (player: Player) => string | undefined): void {
	enterRun = enter;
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
	return shareAllowed(PolicyGate.can(player, "contentSharing"), Flags.flag("daily.enabled"));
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
	// A share join is read once; launch data that is not one is read again if asked (cheap, and
	// it lets a Studio play test stand in a join with setJoinDataForTests and onReady).
	if (joins.has(player)) return arrivals.get(player)?.arrival;
	const launch = parseShareLaunch(joinData(player));
	if (launch === undefined) return undefined;
	const joinedOn = today();
	const arrival = shareArrival(launch, joinedOn);
	// A link dated after today is not a share join, but its joiner is still told why (a toast).
	joins.set(player, { arrival, joinedOn, tried: false });
	if (arrival === undefined) return undefined;
	arrivals.set(player, { arrival, joinedOn });
	logShareJoin(player, arrival.source);
	refresh(player);
	return arrival;
}

/** PolicyGate's answer for contentSharing: "pending" until the player's check has finished. */
function policyAnswer(player: Player): PolicyAnswer {
	const state = PolicyGate.stateOf(player);
	if (state === undefined || state.kind === "pending") return "pending";
	return PolicyGate.can(player, "contentSharing") ? "allowed" : "denied";
}

/**
 * What a share joiner's entry would be now: "enter", why not (shared/daily/share shareEntry), or
 * undefined for a player who did not join through a share link. Never yields.
 */
export function entryDecision(player: Player): "enter" | ShareEntryRefusal | undefined {
	const join = joins.get(player);
	if (join === undefined) return undefined;
	return shareEntry({
		arrival: join.arrival,
		joinedOn: join.joinedOn,
		today: today(),
		dailyEnabled: Flags.flag("daily.enabled"),
		policy: policyAnswer(player),
	});
}

/** Tells the client why the share link did not go into the run (the toast). */
function notice(player: Player, why: string): void {
	print(`[Haulbeam] share join for ${player.UserId} stays in the normal flow: ${why}`);
	if (typeIs(player, "Instance") && player.Parent === Players) player.SetAttribute(SHARE_ATTR.joinNotice, why);
}

/** The entry try, in its own thread: waits for the policy answer, decides, enters. Yields. */
function tryEntry(player: Player): void {
	// A join that would enter but for a pending policy check, or for the flag while the live
	// config has not been read yet, waits for it (bounded, shared/daily/share shareEntryWaits);
	// a wrong date, or the flag off in a config that has been read, is told at once.
	const deadline = os.clock() + ENTRY_WAIT_SECONDS;
	for (;;) {
		if (player.Parent !== Players || os.clock() >= deadline) break;
		const waiting = entryDecision(player);
		if (waiting === undefined || !shareEntryWaits(waiting, policyAnswer(player), Flags.loaded())) break;
		task.wait(0.25);
	}
	if (player.Parent !== Players) return;
	const decision = entryDecision(player);
	if (decision === undefined) return;
	if (decision !== "enter") {
		notice(player, decision);
		return;
	}
	const why = enterRun !== undefined ? enterRun(player) : "no_entry";
	if (why === undefined) {
		print(`[Haulbeam] share join for ${player.UserId}: straight into today's run`);
		return;
	}
	notice(player, why);
}

/**
 * Boot calls this once the player is Ready (profile loaded, first character placed): a share
 * joiner's entry is tried once, in its own thread. Later characters (the run's suit, a respawn)
 * never try again.
 */
export function onReady(player: Player): void {
	readJoin(player); // normally read at profile load already
	const join = joins.get(player);
	if (join === undefined || join.tried) return;
	join.tried = true;
	task.spawn(() => {
		const [ok, err] = pcall(() => tryEntry(player));
		if (!ok) {
			warn(`[Haulbeam] share join entry failed for ${player.UserId}: ${tostring(err)}`);
			notice(player, "error");
		}
	});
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
	joins.delete(player);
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
