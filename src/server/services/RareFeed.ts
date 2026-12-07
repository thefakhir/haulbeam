// The rare-catch feed (slice 13). When a player reboots an Epic-or-better bot, this server
// shows a line about it at once and publishes a small message (template id and content ids,
// shared/feed/feed) on MessagingService; every other server renders the same line from its own
// preset templates. Each server keeps only the last few lines.
// - Rate: one line per publishIntervalSeconds per server; reboots in between are not sent.
//   Lines from other servers are capped too (REMOTE_LINE_INTERVAL_SECONDS), so many live
//   servers cannot flood the feed.
// - Opt-out: a player who turned their name off in Settings is sent with the anonymous
//   template and no name at all.
// - Policy: a player sees the feed only when PolicyGate allows endlessFeed; while their check
//   is pending or failed the server sends them nothing and tells their client to hide it.
// - Flag rareFeed.enabled is read on every send, receive and update, so a kill switch from live
//   config stops it within one update tick.
import { HttpService, MessagingService, Players } from "@rbxts/services";
import { BotRoll } from "shared/collection/roll";
import { FEED } from "shared/content/generatedFeed";
import { FEED_ATTR, FEED_TOPIC, FEED_UPDATE_EVENT } from "shared/feed/contract";
import {
	FeedInbox,
	FeedLine,
	FeedLog,
	FeedMessage,
	FeedRateLimiter,
	FeedSettings,
	REMOTE_LINE_INTERVAL_SECONDS,
	buildFeedMessage,
	feedUpdateFor,
	isFeedWorthy,
	isOptedOut,
	renderFeedLine,
} from "shared/feed/feed";
import { FeedClick, SetFeedOptOut } from "shared/net/remotes";
import { ATTR_READY } from "shared/tow/contract";
import { serverClock } from "../serverClock";
import { logFeedClick } from "./Analytics";
import { flag } from "./Flags";
import * as PolicyGate from "./PolicyGate";
import * as Profile from "./Profile";
import { onClientRemote, remoteEvent } from "./RemoteGuard";

/** Seconds between update ticks: new lines and gate changes reach clients within this. */
const TICK_SECONDS = 1;
const SUBSCRIBE_RETRY_DELAYS = [2, 5, 15];

/**
 * This server's id in feed messages, so it can skip the echo of its own lines (it showed them
 * already). A new GUID, not game.JobId, which is empty in Studio.
 */
const SERVER_ID = HttpService.GenerateGUID(false);

const log = new FeedLog(FEED.shownLines);
const limiter = new FeedRateLimiter(FEED.publishIntervalSeconds);
const remoteLimiter = new FeedRateLimiter(REMOTE_LINE_INTERVAL_SECONDS);
const inbox = new FeedInbox(SERVER_ID, remoteLimiter);
/** False stops messages from the live topic (smoke tests only; receive() still works). */
let liveMessages = true;
/** Where a player's saved settings come from. Replaceable so the smoke test can use a stub. */
let settingsOf: (player: Player) => FeedSettings | undefined = (player) => Profile.sessionOf(player)?.data().settings;
/** Lines changed since the last tick. */
let dirty = false;
/** Player -> what their client was last told: allowed or not. */
const told = new Map<Player, boolean>();
let subscribed = false;

function enabled(): boolean {
	return flag("rareFeed.enabled");
}

/** True when this player may see the feed now. */
export function allowedFor(player: Player): boolean {
	return enabled() && PolicyGate.can(player, "endlessFeed");
}

/** The lines this server shows now, newest first. */
export function lines(): ReadonlyArray<FeedLine> {
	return log.lines();
}

/** This server's sender id (the smoke test sends itself a message with another id). */
export function serverId(): string {
	return SERVER_ID;
}

/** Adds a line to this server's feed. */
function show(line: FeedLine): void {
	log.push(line);
	dirty = true;
}

/**
 * Handles one message from MessagingService (or the smoke test). Returns true when shown: not
 * when it is malformed, this server's own echo, or over the rate for lines from other servers.
 */
export function receive(data: unknown): boolean {
	if (!enabled()) return false;
	const line = inbox.accept(data, serverClock.now());
	if (!line) return false;
	show(line);
	return true;
}

/** Turns messages from the live topic off or back on (smoke tests only). */
export function setLiveMessagesForTests(on: boolean): void {
	liveMessages = on;
}

/** Replaces where saved settings come from (smoke tests only). */
export function setSettingsLookupForTests(lookup: (player: Player) => FeedSettings | undefined): void {
	settingsOf = lookup;
}

/** Lets the next line out at once, both this server's and another's (smoke tests only). */
export function resetLimitsForTests(): void {
	limiter.reset();
	remoteLimiter.reset();
}

/** Sends a message to every server. Replaceable so the smoke test never posts to live servers. */
let publishMessage: (message: FeedMessage) => void = (message) => MessagingService.PublishAsync(FEED_TOPIC, message);

/** Replaces the MessagingService publish (smoke tests only). */
export function setPublishForTests(publisher: (message: FeedMessage) => void): void {
	publishMessage = publisher;
}

function publish(message: FeedMessage): void {
	task.spawn(() => {
		const [ok, err] = pcall(() => publishMessage(message));
		if (!ok) warn(`[Haulbeam] rare feed publish failed: ${tostring(err)}`);
	});
}

/**
 * Called by Fleet after a docked wreck rebooted with its roll. Sends a feed line when the bot is
 * Epic or better, the flag is on and the server's interval has passed.
 */
export function onReboot(player: Player, roll: BotRoll): void {
	// The feed must never break a dock claim: any error here is logged and dropped.
	const [ok, err] = pcall(() => sendReboot(player, roll));
	if (!ok) warn(`[Haulbeam] rare feed line failed: ${tostring(err)}`);
}

function sendReboot(player: Player, roll: BotRoll): void {
	if (!enabled() || !isFeedWorthy(roll.rarity)) return;
	if (!limiter.tryTake(serverClock.now())) return;
	// No profile (should not happen after a reboot): treat as opted out, never show the name.
	const optOut = isOptedOut(settingsOf(player));
	const message = buildFeedMessage({
		sender: SERVER_ID,
		model: roll.model,
		size: roll.size,
		variant: roll.variant,
		displayName: player.DisplayName,
		optOut,
	});
	const line = renderFeedLine(message);
	if (!line) return;
	show(line);
	publish(message);
}

/** Sends each Ready player the feed if it changed, or that it is now hidden or shown. */
function tick(): void {
	const changed = dirty;
	dirty = false;
	for (const player of Players.GetPlayers()) {
		if (player.GetAttribute(ATTR_READY) !== true) continue;
		const update = feedUpdateFor(allowedFor(player), told.get(player), changed, log.lines());
		if (!update) continue;
		remoteEvent(FEED_UPDATE_EVENT)?.FireClient(player, update.allowed, update.lines);
		told.set(player, update.allowed);
	}
}

function subscribe(): void {
	task.spawn(() => {
		for (let attempt = 0; attempt <= SUBSCRIBE_RETRY_DELAYS.size(); attempt++) {
			if (attempt > 0) task.wait(SUBSCRIBE_RETRY_DELAYS[attempt - 1]);
			const [ok, err] = pcall(() =>
				MessagingService.SubscribeAsync(FEED_TOPIC, (packet) => {
					if (liveMessages) receive((packet as { Data?: unknown }).Data);
				}),
			);
			if (ok) {
				subscribed = true;
				return;
			}
			warn(`[Haulbeam] rare feed subscribe failed (try ${attempt + 1}): ${tostring(err)}`);
		}
		warn("[Haulbeam] rare feed: not subscribed; this server shows only its own lines");
	});
}

/** True once the MessagingService subscription is live (the smoke test reports it). */
export function isSubscribed(): boolean {
	return subscribed;
}

/**
 * Saves the player's choice (SetFeedOptOut) and mirrors it to their FeedOptOut attribute, which
 * the client's button reads. Returns false when they have no profile (nothing saved).
 */
export function saveOptOut(player: Player, optOut: boolean): boolean {
	const settings = settingsOf(player);
	if (!settings) return false;
	settings.feedOptOut = optOut;
	player.SetAttribute(FEED_ATTR.optOut, optOut);
	return true;
}

export function start(): void {
	subscribe();
	onClientRemote(SetFeedOptOut, (player, [optOut]) => saveOptOut(player, optOut));
	onClientRemote(FeedClick, (player) => {
		if (allowedFor(player)) logFeedClick(player);
	});
	Players.PlayerRemoving.Connect((player) => told.delete(player));
	task.spawn(() => {
		for (;;) {
			task.wait(TICK_SECONDS);
			const [ok, err] = pcall(tick);
			if (!ok) warn(`[Haulbeam] rare feed tick failed: ${tostring(err)}`);
		}
	});
}
