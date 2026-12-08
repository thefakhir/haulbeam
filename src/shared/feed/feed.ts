// The rare-catch feed's rules (slice 13). A player reboots an Epic-or-better bot; their server
// builds a small message of a template id and content ids (never text), publishes it to every
// server, and each server renders the line from its own preset templates and content. Only the
// player's display name crosses servers as text, and only when they have not opted out.
// Pure: no Roblox services, so Lune specs can use it.
import { isModelId, isRarityId, isSizeId, isVariantId, modelOf, rarityOf, rarityRank, sizeOf, variantOf } from "shared/collection/catalog";
import type { ModelId, RarityId, SizeId, VariantId } from "shared/content/generatedCollection";
import { FEED, FeedConstants, FeedTemplateId } from "shared/content/generatedFeed";

/** Wire version of a FeedMessage. A server drops messages of any other version. */
export const FEED_MESSAGE_VERSION = 1;
/** Longest sender id a message may carry (a GUID is 36). */
const MAX_SENDER_LENGTH = 64;
/**
 * Seconds between lines this server takes from other servers. Each server sends at most one line
 * per publishIntervalSeconds, but with many servers live the lines from all of them add up; past
 * this rate the rest are dropped, so the feed stays readable.
 */
export const REMOTE_LINE_INTERVAL_SECONDS = 3;
/** Size and variant ids left out of a line: "a Standard Standard Pincer" reads badly. */
const PLAIN_ID = "standard";

/**
 * What one server sends every other server. Short keys keep it far below the 1 KB limit.
 * v: version; s: sender (the publishing server's id, so it can skip its own echo); t: template;
 * m, z, x: model, size and variant ids; n: display name, present only with the named template.
 */
export interface FeedMessage {
	readonly v: typeof FEED_MESSAGE_VERSION;
	readonly s: string;
	readonly t: FeedTemplateId;
	readonly m: ModelId;
	readonly z: SizeId;
	readonly x: VariantId;
	readonly n?: string;
}

/** A rendered line, as the client shows it. */
export interface FeedLine {
	readonly text: string;
	readonly rarity: RarityId;
}

/** True when a bot of this tier goes in the feed. */
export function isFeedWorthy(rarity: RarityId, feed: FeedConstants = FEED): boolean {
	return rarityRank(rarity) >= rarityRank(feed.minRarity);
}

/**
 * The display name as a feed line may carry it, or undefined when it cannot be used: empty,
 * not valid UTF-8, longer than maxNameLength characters, or holding a control character or a
 * brace. Roblox display names never hold those, so undefined means something is wrong and the
 * caller falls back to the anonymous template (sender) or drops the line (receiver).
 */
export function cleanName(name: unknown, feed: FeedConstants = FEED): string | undefined {
	if (!typeIs(name, "string")) return undefined;
	const [trimmed] = string.gsub(string.gsub(name, "^%s+", "")[0], "%s+$", "");
	if (trimmed.size() === 0 || trimmed.size() > feed.maxNameLength * 4) return undefined;
	const [length] = utf8.len(trimmed);
	if (!typeIs(length, "number") || length > feed.maxNameLength) return undefined;
	if (string.find(trimmed, "[%c{}]")[0] !== undefined) return undefined;
	return trimmed;
}

export interface FeedEvent {
	/** The publishing server's id. */
	readonly sender: string;
	readonly model: ModelId;
	readonly size: SizeId;
	readonly variant: VariantId;
	/** The player's display name (Player.DisplayName). */
	readonly displayName: string;
	/** The player's saved opt-out. True keeps the name out of the message entirely. */
	readonly optOut: boolean;
}

/**
 * The message for one reboot. An opted-out player, or a name that fails cleanName, gets the
 * anonymous template and no name field at all.
 */
export function buildFeedMessage(event: FeedEvent, feed: FeedConstants = FEED): FeedMessage {
	const name = event.optOut ? undefined : cleanName(event.displayName, feed);
	const base = { v: FEED_MESSAGE_VERSION, s: event.sender, m: event.model, z: event.size, x: event.variant } as const;
	return name === undefined ? { ...base, t: "anonymous" } : { ...base, t: "named", n: name };
}

/**
 * Reads a message from another server. Every field is checked against this server's content;
 * anything unknown, missing or out of range returns undefined and the line is dropped. Keys
 * this version does not know are ignored, so a newer server may add one without breaking older
 * servers; a change older servers must not read bumps the version instead.
 */
export function parseFeedMessage(value: unknown, feed: FeedConstants = FEED): FeedMessage | undefined {
	if (!typeIs(value, "table")) return undefined;
	const t = value as { [key: string]: unknown };
	if (t.v !== FEED_MESSAGE_VERSION) return undefined;
	const sender = t.s;
	if (!typeIs(sender, "string") || sender.size() === 0 || sender.size() > MAX_SENDER_LENGTH) return undefined;
	const [model, size, variant] = [t.m, t.z, t.x];
	if (!isModelId(model) || !isSizeId(size) || !isVariantId(variant)) return undefined;
	const base = { v: FEED_MESSAGE_VERSION, s: sender, m: model, z: size, x: variant } as const;
	if (t.t === "anonymous") {
		return t.n === undefined ? { ...base, t: "anonymous" } : undefined;
	}
	if (t.t === "named") {
		const name = cleanName(t.n, feed);
		return name !== undefined && name === t.n ? { ...base, t: "named", n: name } : undefined;
	}
	return undefined;
}

/** "an" before a vowel sound's letter, "a" otherwise (by the first letter only). */
export function articleFor(word: string): string {
	const first = string.lower(string.sub(word, 1, 1));
	return first === "a" || first === "e" || first === "i" || first === "o" || first === "u" ? "an" : "a";
}

/**
 * Fills a preset template. Each {key} is replaced once from `values` (a missing key becomes
 * empty), {a} becomes "a" or "an" for the next non-empty piece, and runs of spaces collapse,
 * so a left-out size or variant leaves no gap. Values are never searched for placeholders, so
 * a name holding "{model}" stays as written.
 */
export function fillTemplate(template: string, values: { readonly [key: string]: string | undefined }): string {
	// Split into literal text and placeholder pieces.
	const pieces = new Array<{ readonly key?: string; readonly text: string }>();
	let at = 1;
	for (;;) {
		const [s, e, key] = string.find(template, "{(%a+)}", at);
		if (s === undefined || e === undefined) break;
		if (s > at) pieces.push({ text: string.sub(template, at, s - 1) });
		pieces.push({ key: key as string, text: "" });
		at = e + 1;
	}
	if (at <= template.size()) pieces.push({ text: string.sub(template, at) });

	const resolved = pieces.map((p) => (p.key === undefined || p.key === "a" ? p.text : (values[p.key] ?? "")));
	const out = new Array<string>();
	for (let i = 0; i < pieces.size(); i++) {
		if (pieces[i].key !== "a") {
			out.push(resolved[i]);
			continue;
		}
		let following = "";
		for (let j = i + 1; j < pieces.size() && following === ""; j++) {
			if (pieces[j].key === "a") continue;
			const [word] = string.gsub(resolved[j], "^%s+", "");
			following = word;
		}
		out.push(articleFor(following));
	}
	let [text] = string.gsub(out.join(""), "%s+", " ");
	[text] = string.gsub(text, "^ ", "");
	[text] = string.gsub(text, " $", "");
	[text] = string.gsub(text, " ([!.,?])", "%1");
	return text;
}

/** The line for a message, from this server's templates and content names. */
export function renderFeedLine(message: FeedMessage, feed: FeedConstants = FEED): FeedLine | undefined {
	const model = modelOf(message.m);
	if (!isFeedWorthy(model.rarity, feed)) return undefined;
	if (message.t === "named" && message.n === undefined) return undefined;
	const values = {
		name: message.t === "named" ? message.n : undefined,
		size: message.z === PLAIN_ID ? "" : sizeOf(message.z).displayName,
		variant: message.x === PLAIN_ID ? "" : variantOf(message.x).displayName,
		model: model.displayName,
		rarity: rarityOf(model.rarity).displayName,
	};
	return { text: fillTemplate(feed.templates[message.t], values), rarity: model.rarity };
}

/** One feed line per interval per server; a reboot in between is not sent (dropped, not queued). */
export class FeedRateLimiter {
	private last: number | undefined;

	constructor(private readonly intervalSeconds: number) {}

	/** True (and the interval starts again) when a line may go out at `now`. */
	tryTake(now: number): boolean {
		if (this.last !== undefined && now - this.last < this.intervalSeconds) return false;
		this.last = now;
		return true;
	}

	/** Forgets the last line, so the next one goes out at once (smoke tests only). */
	reset(): void {
		this.last = undefined;
	}
}

/**
 * Lines from other servers. A message is parsed, this server's own echo is skipped and the line
 * is rendered before the rate is checked, so junk and echoes never use up the slot.
 */
export class FeedInbox {
	constructor(
		private readonly selfId: string,
		private readonly limiter: FeedRateLimiter,
		private readonly feed: FeedConstants = FEED,
	) {}

	/** The line to show for this message at `now`, or undefined when it is dropped. */
	accept(data: unknown, now: number): FeedLine | undefined {
		const message = parseFeedMessage(data, this.feed);
		if (!message || message.s === this.selfId) return undefined;
		const line = renderFeedLine(message, this.feed);
		if (!line) return undefined;
		return this.limiter.tryTake(now) ? line : undefined;
	}
}

/** The part of a player's saved settings the feed reads and writes. */
export interface FeedSettings {
	feedOptOut?: boolean;
}

/**
 * True when the player's name stays out of the feed. Only a saved false shows the name: no
 * settings (no profile) or a missing value counts as opted out.
 */
export function isOptedOut(settings: FeedSettings | undefined): boolean {
	return settings?.feedOptOut !== false;
}

/**
 * What the server sends a player's client on an update tick, or undefined when nothing changed
 * for them. A player who may not see the feed gets (false, []) once, never lines.
 * - allowed: they may see the feed now. told: what their client was last told, if anything.
 * - changed: the lines changed since the last tick.
 */
export function feedUpdateFor(
	allowed: boolean,
	told: boolean | undefined,
	changed: boolean,
	lines: ReadonlyArray<FeedLine>,
): { readonly allowed: boolean; readonly lines: ReadonlyArray<FeedLine> } | undefined {
	if (told === allowed && !(allowed && changed)) return undefined;
	return allowed ? { allowed: true, lines } : { allowed: false, lines: [] };
}

/** The latest lines only, newest first: never an endless list. */
export class FeedLog {
	private readonly items = new Array<FeedLine>();

	constructor(private readonly capacity: number) {}

	push(line: FeedLine): void {
		this.items.unshift(line);
		while (this.items.size() > this.capacity) this.items.pop();
	}

	lines(): ReadonlyArray<FeedLine> {
		return [...this.items];
	}
}

/** Parses the client's view of RareFeedUpdate lines; drops anything malformed. */
export function parseFeedLines(value: unknown, feed: FeedConstants = FEED): FeedLine[] {
	const out = new Array<FeedLine>();
	if (!typeIs(value, "table")) return out;
	for (const item of value as Array<unknown>) {
		if (out.size() >= feed.shownLines) break;
		if (!typeIs(item, "table")) continue;
		const { text, rarity } = item as { text?: unknown; rarity?: unknown };
		if (!typeIs(text, "string") || text.size() === 0 || text.size() > 200) continue;
		if (!typeIs(rarity, "string") || !isRarityId(rarity)) continue;
		out.push({ text, rarity });
	}
	return out;
}
