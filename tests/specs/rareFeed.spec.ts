// The rare-catch feed's rules (slice 13): only Epic-or-better reboots go in; lines come only from
// the preset templates and this server's content names (nothing from another server reaches a
// line as text except a checked display name); an opted-out player's name is never sent; one
// line per 10 s per server; only the last 5 lines are kept.
// Run: scripts/test-file.sh tests/specs/rareFeed.spec.ts
import { FEED, FeedConstants } from "shared/content/generatedFeed";
import {
	FEED_MESSAGE_VERSION,
	FeedInbox,
	FeedLog,
	FeedMessage,
	FeedRateLimiter,
	REMOTE_LINE_INTERVAL_SECONDS,
	articleFor,
	buildFeedMessage,
	cleanName,
	feedUpdateFor,
	fillTemplate,
	isFeedWorthy,
	isOptedOut,
	parseFeedLines,
	parseFeedMessage,
	renderFeedLine,
} from "shared/feed/feed";
import { describe, expect } from "./harness";

const SENDER = "11111111-2222-3333-4444-555555555555";

function event(optOut: boolean, displayName = "Nova") {
	return { sender: SENDER, model: "scuttler_pincer", size: "colossal", variant: "chrome", displayName, optOut } as const;
}

function lineOf(message: FeedMessage | undefined): string {
	if (!message) return "<no message>";
	return renderFeedLine(message)?.text ?? "<no line>";
}

describe("which reboots go in the feed", (it) => {
	it("Epic and Legendary only, from content (minRarity E)", () => {
		expect(FEED.minRarity).toBe("E");
		expect(isFeedWorthy("C")).toBe(false);
		expect(isFeedWorthy("U")).toBe(false);
		expect(isFeedWorthy("R")).toBe(false);
		expect(isFeedWorthy("E")).toBe(true);
		expect(isFeedWorthy("L")).toBe(true);
	});
	it("a receiver drops a message for a model below the lowest tier", () => {
		const rare = buildFeedMessage({ ...event(false), model: "orbiter_halo" });
		expect(renderFeedLine(rare) === undefined).toBe(true);
	});
});

describe("templates only", (it) => {
	it("renders the named template with content names", () => {
		expect(lineOf(buildFeedMessage(event(false)))).toBe("Nova rebooted a Colossal Chrome Pincer!");
	});
	it("leaves out a Standard size and variant and picks a or an", () => {
		const plain = buildFeedMessage({ ...event(false), size: "standard", variant: "standard" });
		expect(lineOf(plain)).toBe("Nova rebooted a Pincer!");
		const inverted = buildFeedMessage({ ...event(false), size: "standard", variant: "inverted" });
		expect(lineOf(inverted)).toBe("Nova rebooted an Inverted Pincer!");
		const legendary = buildFeedMessage({ ...event(false), model: "walker_strider", size: "huge", variant: "standard" });
		expect(lineOf(legendary)).toBe("Nova rebooted a Huge Mech Strider!");
	});
	it("the line's rarity is the model's tier on the receiving server", () => {
		expect(renderFeedLine(buildFeedMessage(event(false)))?.rarity).toBe("E");
		expect(renderFeedLine(buildFeedMessage({ ...event(false), model: "walker_strider" }))?.rarity).toBe("L");
	});
	it("a message carries ids and a name, never text of the line", () => {
		const m = buildFeedMessage(event(false)) as unknown as { [key: string]: unknown };
		let keys = 0;
		for (const [key] of pairs(m)) {
			keys += 1;
			expect(["v", "s", "t", "m", "z", "x", "n"].includes(key as string)).toBe(true);
		}
		expect(keys).toBe(7);
		expect(m.v).toBe(FEED_MESSAGE_VERSION);
	});
	it("ignores any text a sender adds: only known ids and the name reach the line", () => {
		const forged = {
			v: 1,
			s: "other",
			t: "named",
			m: "scuttler_pincer",
			z: "huge",
			x: "standard",
			n: "Nova",
			text: "FREE ROBUX at example dot com",
			extra: "{name}",
		};
		const parsed = parseFeedMessage(forged);
		expect(lineOf(parsed)).toBe("Nova rebooted a Huge Pincer!");
	});
	it("drops unknown versions, templates, ids and bad names", () => {
		const good = { v: 1, s: "other", t: "named", m: "scuttler_pincer", z: "huge", x: "standard", n: "Nova" };
		expect(parseFeedMessage(good) !== undefined).toBe(true);
		const bad: Array<{ [key: string]: unknown }> = [
			{ ...good, v: 2 },
			{ ...good, v: "1" },
			{ ...good, t: "custom" },
			{ ...good, t: undefined },
			{ ...good, m: "scuttler_nope" },
			{ ...good, z: "mega" },
			{ ...good, x: 3 },
			{ ...good, s: "" },
			{ ...good, s: string.rep("s", 65) },
			{ ...good, n: undefined },
			{ ...good, n: "" },
			{ ...good, n: string.rep("a", 21) },
			{ ...good, n: "line\nbreak" },
			{ ...good, n: "{model}" },
			{ ...good, n: 42 },
			{ ...good, t: "anonymous" },
		];
		for (const b of bad) expect(parseFeedMessage(b) === undefined).toBe(true);
		expect(parseFeedMessage("Nova rebooted a Pincer!") === undefined).toBe(true);
		expect(parseFeedMessage(undefined) === undefined).toBe(true);
	});
	it("fills each placeholder once: a value that looks like a placeholder stays as written", () => {
		expect(fillTemplate("{name} got {a} {model}!", { name: "{model}", model: "Orb" })).toBe("{model} got an Orb!");
		expect(fillTemplate("{name} got {a} {size} {model}!", { name: "X", size: "", model: "Pincer" })).toBe("X got a Pincer!");
		expect(fillTemplate("{unknown} {model}", { model: "Gyro" })).toBe("Gyro");
	});
	it("articles", () => {
		expect(articleFor("Epic")).toBe("an");
		expect(articleFor("Huge")).toBe("a");
		expect(articleFor("")).toBe("a");
	});
});

describe("opt-out hides the name", (it) => {
	it("an opted-out player is sent with the anonymous template and no name field", () => {
		const m = buildFeedMessage(event(true));
		expect(m.t).toBe("anonymous");
		expect(m.n === undefined).toBe(true);
		const wire = m as unknown as { [key: string]: unknown };
		for (const [, value] of pairs(wire)) expect(value === "Nova").toBe(false);
		expect(lineOf(m)).toBe("A pilot rebooted a Colossal Chrome Pincer!");
	});
	it("the anonymous line survives a round trip through a receiving server", () => {
		expect(lineOf(parseFeedMessage(buildFeedMessage(event(true))))).toBe("A pilot rebooted a Colossal Chrome Pincer!");
	});
	it("a name that cannot be shown falls back to anonymous on the sender", () => {
		expect(buildFeedMessage(event(false, "bad\tname")).t).toBe("anonymous");
		expect(buildFeedMessage(event(false, "")).t).toBe("anonymous");
		expect(buildFeedMessage(event(false, string.rep("a", 21))).t).toBe("anonymous");
	});
	it("cleanName keeps a normal or non-ASCII display name of up to 20 characters", () => {
		expect(cleanName("Nova_Star")).toBe("Nova_Star");
		expect(cleanName("  Nova  ")).toBe("Nova");
		expect(cleanName(string.rep("a", 20))).toBe(string.rep("a", 20));
		// "Zoë" and five CJK characters are within 20 characters (more bytes).
		expect(cleanName("Zoë")).toBe("Zoë");
		expect(cleanName("天空の星々")).toBe("天空の星々");
		expect(cleanName("\xFF\xFE") === undefined).toBe(true);
	});
});

describe("rate limit and length", (it) => {
	it("one line per 10 s per server; extra reboots are dropped, not queued", () => {
		expect(FEED.publishIntervalSeconds).toBe(10);
		const limiter = new FeedRateLimiter(FEED.publishIntervalSeconds);
		expect(limiter.tryTake(100)).toBe(true);
		expect(limiter.tryTake(100)).toBe(false);
		expect(limiter.tryTake(109.9)).toBe(false);
		expect(limiter.tryTake(110)).toBe(true);
		expect(limiter.tryTake(115)).toBe(false);
		expect(limiter.tryTake(125)).toBe(true);
	});
	it("a flood of 100 reboots in 60 s sends at most 6 lines", () => {
		const limiter = new FeedRateLimiter(FEED.publishIntervalSeconds);
		let sent = 0;
		for (let i = 0; i < 100; i++) if (limiter.tryTake(i * 0.6)) sent += 1;
		expect(sent).toBe(6);
	});
	it("keeps only the last 5 lines, newest first", () => {
		expect(FEED.shownLines).toBe(5);
		const log = new FeedLog(FEED.shownLines);
		for (let i = 1; i <= 8; i++) log.push({ text: `line ${i}`, rarity: "E" });
		const lines = log.lines();
		expect(lines.size()).toBe(5);
		expect(lines[0].text).toBe("line 8");
		expect(lines[4].text).toBe("line 4");
	});
	it("the client keeps at most 5 well-formed lines", () => {
		const raw: Array<unknown> = [
			{ text: "a", rarity: "E" },
			{ text: 5, rarity: "E" },
			{ text: "b", rarity: "X" },
			"c",
			{ text: "d", rarity: "L" },
			{ text: "e", rarity: "E" },
			{ text: "f", rarity: "E" },
			{ text: "g", rarity: "E" },
			{ text: "h", rarity: "E" },
		];
		const lines = parseFeedLines(raw);
		expect(lines.size()).toBe(5);
		expect(lines[0].text).toBe("a");
		expect(lines[1].text).toBe("d");
		expect(parseFeedLines("nope").size()).toBe(0);
	});
	it("a smaller interval in content is honoured by the same limiter", () => {
		const quick: FeedConstants = { ...FEED, publishIntervalSeconds: 30 };
		const limiter = new FeedRateLimiter(quick.publishIntervalSeconds);
		expect(limiter.tryTake(0)).toBe(true);
		expect(limiter.tryTake(29)).toBe(false);
		expect(limiter.tryTake(30)).toBe(true);
	});
});

describe("lines from other servers", (it) => {
	const SELF = "this-server";
	const other = (n: string) => ({ v: 1, s: "other", t: "named", m: "scuttler_pincer", z: "huge", x: "standard", n });
	it("takes at most one line per REMOTE_LINE_INTERVAL_SECONDS and drops the rest", () => {
		const inbox = new FeedInbox(SELF, new FeedRateLimiter(REMOTE_LINE_INTERVAL_SECONDS));
		expect(inbox.accept(other("A"), 0)?.text).toBe("A rebooted a Huge Pincer!");
		expect(inbox.accept(other("B"), 1) === undefined).toBe(true);
		expect(inbox.accept(other("C"), REMOTE_LINE_INTERVAL_SECONDS - 0.1) === undefined).toBe(true);
		expect(inbox.accept(other("D"), REMOTE_LINE_INTERVAL_SECONDS)?.text).toBe("D rebooted a Huge Pincer!");
	});
	it("a flood from 100 servers in 60 s shows at most one line per interval", () => {
		const inbox = new FeedInbox(SELF, new FeedRateLimiter(REMOTE_LINE_INTERVAL_SECONDS));
		let shown = 0;
		for (let i = 0; i < 600; i++) if (inbox.accept(other(`P${i % 50}`), i * 0.1)) shown += 1;
		expect(shown).toBe(math.ceil(60 / REMOTE_LINE_INTERVAL_SECONDS));
	});
	it("junk, below-tier lines and this server's own echo never use up the slot", () => {
		const inbox = new FeedInbox(SELF, new FeedRateLimiter(REMOTE_LINE_INTERVAL_SECONDS));
		expect(inbox.accept("junk", 0) === undefined).toBe(true);
		expect(inbox.accept({ ...other("A"), s: SELF }, 0) === undefined).toBe(true);
		expect(inbox.accept({ ...other("A"), m: "orbiter_halo" }, 0) === undefined).toBe(true);
		expect(inbox.accept({ ...other("A"), n: "{model}" }, 0) === undefined).toBe(true);
		expect(inbox.accept(other("B"), 0)?.text).toBe("B rebooted a Huge Pincer!");
	});
	it("reset lets the next line in at once", () => {
		const limiter = new FeedRateLimiter(REMOTE_LINE_INTERVAL_SECONDS);
		const inbox = new FeedInbox(SELF, limiter);
		expect(inbox.accept(other("A"), 0) !== undefined).toBe(true);
		expect(inbox.accept(other("B"), 0) === undefined).toBe(true);
		limiter.reset();
		expect(inbox.accept(other("B"), 0) !== undefined).toBe(true);
	});
});

describe("the server's per-player decisions", (it) => {
	it("only a saved false shows the name: no profile or no value keeps it out", () => {
		expect(isOptedOut(undefined)).toBe(true);
		expect(isOptedOut({})).toBe(true);
		expect(isOptedOut({ feedOptOut: true })).toBe(true);
		expect(isOptedOut({ feedOptOut: false })).toBe(false);
	});
	it("an opted-in player's message carries the name; an opted-out one's has no name field", () => {
		const named = buildFeedMessage({ ...event(isOptedOut({ feedOptOut: false })) });
		expect(named.t).toBe("named");
		expect(named.n).toBe("Nova");
		const hidden = buildFeedMessage({ ...event(isOptedOut({ feedOptOut: true })) });
		expect(hidden.t).toBe("anonymous");
		expect(hidden.n === undefined).toBe(true);
		expect(lineOf(hidden)).toBe("A pilot rebooted a Colossal Chrome Pincer!");
	});
	const lines = [{ text: "Nova rebooted a Pincer!", rarity: "E" as const }];
	it("a denied or pending player gets (false, []) once, never lines", () => {
		const first = feedUpdateFor(false, undefined, true, lines);
		expect(first !== undefined && first.allowed === false && first.lines.size() === 0).toBe(true);
		expect(feedUpdateFor(false, false, true, lines) === undefined).toBe(true);
		expect(feedUpdateFor(false, false, false, lines) === undefined).toBe(true);
		const revoked = feedUpdateFor(false, true, false, lines);
		expect(revoked !== undefined && revoked.allowed === false && revoked.lines.size() === 0).toBe(true);
	});
	it("an allowed player gets the lines when first allowed and whenever they change", () => {
		const first = feedUpdateFor(true, undefined, false, lines);
		expect(first !== undefined && first.allowed && first.lines.size() === 1).toBe(true);
		const opened = feedUpdateFor(true, false, false, lines);
		expect(opened !== undefined && opened.allowed && opened.lines.size() === 1).toBe(true);
		expect(feedUpdateFor(true, true, false, lines) === undefined).toBe(true);
		const changed = feedUpdateFor(true, true, true, lines);
		expect(changed !== undefined && changed.allowed && changed.lines.size() === 1).toBe(true);
	});
});
