// The reveal payload: its shape, the client guard, and the card view built from it.
import {
	REVEAL_PAYLOAD_VERSION,
	STORED_TEXT,
	formatRate,
	RevealPayload,
	buildRevealPayload,
	parseRevealPayload,
	revealCardView,
} from "shared/collection/reveal";
import { describe, expect } from "./harness";

const PAYLOAD = buildRevealPayload({
	id: "w12",
	roll: { model: "scuttler_rustback", rarity: "C", size: "small", variant: "standard" },
	rateBp: 80000,
});

function withField(key: string, value: unknown): unknown {
	const copy: { [key: string]: unknown } = {};
	for (const [k, v] of pairs(PAYLOAD as unknown as { [key: string]: unknown })) copy[k as string] = v;
	copy[key] = value;
	return copy;
}

describe("buildRevealPayload", (it) => {
	it("has exactly the wire keys, ids and numbers only", () => {
		let keys = 0;
		for (const [k] of pairs(PAYLOAD as unknown as { [key: string]: unknown })) {
			keys++;
			const wire = ["v", "id", "model", "size", "variant", "rateBp", "firstOfModel", "stored"];
			expect(wire.includes(k as string)).toBe(true);
		}
		expect(keys).toBe(8);
		expect(PAYLOAD.v).toBe(REVEAL_PAYLOAD_VERSION);
		expect(PAYLOAD.id).toBe("w12");
		expect(PAYLOAD.model).toBe("scuttler_rustback");
		expect(PAYLOAD.size).toBe("small");
		expect(PAYLOAD.variant).toBe("standard");
		expect(PAYLOAD.rateBp).toBe(80000);
		expect(PAYLOAD.firstOfModel).toBe(false);
		expect(PAYLOAD.stored).toBe(false);
	});
	it("carries stored for a bot sent to storage", () => {
		const p = buildRevealPayload({
			id: "w2",
			roll: { model: "scuttler_rustback", rarity: "C", size: "small", variant: "standard" },
			rateBp: 0,
			stored: true,
		});
		expect(p.stored).toBe(true);
		expect(parseRevealPayload(p)?.stored).toBe(true);
	});
	it("carries firstOfModel when given", () => {
		const p = buildRevealPayload({
			id: "w1",
			roll: { model: "walker_strider", rarity: "L", size: "colossal", variant: "chrome" },
			rateBp: 10000,
			firstOfModel: true,
		});
		expect(p.firstOfModel).toBe(true);
	});
});

describe("parseRevealPayload", (it) => {
	it("accepts a built payload", () => {
		const parsed = parseRevealPayload(PAYLOAD);
		expect(parsed !== undefined).toBe(true);
		expect(parsed?.model).toBe("scuttler_rustback");
	});
	it("rejects non-tables", () => {
		expect(parseRevealPayload(undefined)).toBe(undefined);
		expect(parseRevealPayload("w1")).toBe(undefined);
		expect(parseRevealPayload(5)).toBe(undefined);
	});
	it("rejects a wrong version, unknown ids, extra keys and bad numbers", () => {
		expect(parseRevealPayload(withField("v", 2))).toBe(undefined);
		expect(parseRevealPayload(withField("model", "nebula_moth"))).toBe(undefined);
		expect(parseRevealPayload(withField("size", "giant"))).toBe(undefined);
		expect(parseRevealPayload(withField("variant", "gold"))).toBe(undefined);
		expect(parseRevealPayload(withField("rarity", "L"))).toBe(undefined);
		expect(parseRevealPayload(withField("rateBp", 1.5))).toBe(undefined);
		expect(parseRevealPayload(withField("rateBp", -1))).toBe(undefined);
		expect(parseRevealPayload(withField("rateBp", "8"))).toBe(undefined);
		expect(parseRevealPayload(withField("ratePerSecond", 8))).toBe(undefined);
		expect(parseRevealPayload(withField("firstOfModel", 1))).toBe(undefined);
		expect(parseRevealPayload(withField("stored", "yes"))).toBe(undefined);
		expect(parseRevealPayload(withField("id", ""))).toBe(undefined);
		expect(parseRevealPayload(withField("id", string.rep("w", 65)))).toBe(undefined);
	});
	it("rejects a missing key", () => {
		expect(parseRevealPayload(withField("firstOfModel", undefined))).toBe(undefined);
		expect(parseRevealPayload(withField("stored", undefined))).toBe(undefined);
	});
	it("accepts known mutations and rejects unknown, repeated or malformed ones (slice 8)", () => {
		expect(parseRevealPayload(withField("muts", ["frosted"]))?.muts?.join(",")).toBe("frosted");
		expect(parseRevealPayload(withField("muts", ["glittery"]))).toBe(undefined);
		expect(parseRevealPayload(withField("muts", ["frosted", "frosted"]))).toBe(undefined);
		expect(parseRevealPayload(withField("muts", "frosted"))).toBe(undefined);
		expect(parseRevealPayload(withField("muts", { a: "frosted" }))).toBe(undefined);
		expect(parseRevealPayload(withField("muts", [1]))).toBe(undefined);
		expect(parseRevealPayload(withField("muts", ["frosted", "frosted", "frosted", "frosted", "frosted", "frosted"]))).toBe(undefined);
	});
	it("leaves muts out when the roll has none", () => {
		expect(PAYLOAD.muts).toBe(undefined);
		expect(parseRevealPayload(PAYLOAD)?.muts).toBe(undefined);
	});
});

describe("formatRate", (it) => {
	it("shows whole Scrap per second plain and fractions with up to two decimals", () => {
		expect(formatRate(80000)).toBe("8");
		expect(formatRate(6000)).toBe("0.6");
		expect(formatRate(13200)).toBe("1.32");
		expect(formatRate(10050)).toBe("1");
		expect(formatRate(0)).toBe("0");
	});
});

describe("revealCardView", (it) => {
	it("adds each mutation to the line (slice 8: the guide's Frosted first catch)", () => {
		const view = revealCardView(parseRevealPayload(withField("muts", ["frosted"]))!);
		expect(view.subtitle).toBe("Common · Small · Frosted!");
	});
	it("names the bot with rarity and size, leaving out the Standard variant", () => {
		const view = revealCardView(PAYLOAD);
		expect(view.title).toBe("Rust Scuttler");
		expect(view.subtitle).toBe("Common · Small");
		expect(view.familyName).toBe("Scuttlers");
		expect(view.rarityLetter).toBe("C");
		expect(view.rarityColorHex).toBe("#B8C0CC");
		expect(view.rateText).toBe("+8 Scrap/s");
		expect(revealCardView({ ...PAYLOAD, rateBp: 6000 }).rateText).toBe("+0.6 Scrap/s");
		expect(revealCardView({ ...PAYLOAD, rateBp: 0, stored: true }).rateText).toBe(STORED_TEXT);
		expect(view.isNew).toBe(false);
		expect(view.primaryHex).toBe("#C8612E");
		expect(view.secondaryHex).toBe("#2FB8A6");
	});
	it("shows a non-standard variant and its paint", () => {
		const chrome: RevealPayload = { ...PAYLOAD, model: "walker_strider", size: "colossal", variant: "chrome" };
		const view = revealCardView(chrome);
		expect(view.title).toBe("Mech Strider");
		expect(view.subtitle).toBe("Legendary · Colossal · Chrome");
		expect(view.look.doubleStroke).toBe(true);
		expect(view.primaryHex).toBe("#D8DEE8");
		expect(view.secondaryHex).toBe("#2A2D38");
	});
	it("swaps the pair for Inverted and uses fixed paint for Prototype", () => {
		const inv = revealCardView({ ...PAYLOAD, variant: "inverted" });
		expect(inv.primaryHex).toBe("#2FB8A6");
		expect(inv.secondaryHex).toBe("#C8612E");
		const proto = revealCardView({ ...PAYLOAD, variant: "prototype" });
		expect(proto.primaryHex).toBe("#14151C");
		expect(proto.secondaryHex).toBe("#F2ECFF");
	});
});
