// The Registry (slice 7): the models-only denominator, reward thresholds, stretch pages that grant
// nothing, recording and backfill, cosmetics (grant, equip) and the attribute encoding.
import { BOT_MODELS, SIZES, VARIANTS } from "shared/content/generatedCollection";
import { COSMETICS, REGISTRY, REGISTRY_PAGES } from "shared/content/generatedRegistry";
import {
	RegistryBook,
	backfill,
	decodeBook,
	decodeOwned,
	earnedCosmetics,
	encodeBook,
	encodeOwned,
	equip,
	equippedIn,
	meetsThreshold,
	neededFor,
	normalizeBook,
	normalizeCosmetics,
	progressOf,
	recordSeen,
	settleBook,
	syncRewards,
} from "shared/registry/book";
import { CosmeticsState } from "shared/profile/schema";
import { describe, expect } from "./harness";

function bookWith(models: ReadonlyArray<string>): RegistryBook {
	const book: RegistryBook = {};
	for (const m of models) recordSeen(book, { model: m, size: 10000, variant: "standard" });
	return book;
}

function firstN(page: number, n: number): Array<string> {
	const out = new Array<string>();
	const models = REGISTRY_PAGES[page].models;
	for (let i = 0; i < n; i++) out.push(models[i]);
	return out;
}

function fresh(): CosmeticsState {
	return { owned: [], equipped: {} };
}

describe("registry denominator", (it) => {
	it("counts models only: 25 over 5 family pages of 5", () => {
		let total = 0;
		for (const p of REGISTRY_PAGES) total += p.models.size();
		expect(total).toBe(25);
		expect(REGISTRY.denominator).toBe(25);
		expect(REGISTRY_PAGES.size()).toBe(5);
		expect(progressOf({}).total).toBe(25);
	});
	it("every page model is a bot model of that family", () => {
		let ok = true;
		for (const p of REGISTRY_PAGES) {
			for (const id of p.models) {
				const row = BOT_MODELS.find((m) => m.id === id);
				if (row === undefined || row.family !== p.family) ok = false;
			}
		}
		expect(ok).toBe(true);
	});
	it("unknown model keys in a save never count", () => {
		const book: RegistryBook = { sentinel_warden: { sizes: 1, variants: 1 }, not_a_bot: { sizes: 0, variants: 0 } };
		expect(progressOf(book).seen).toBe(0);
		expect(recordSeen(book, { model: "not_a_bot", size: 10000, variant: "standard" }) === undefined).toBe(true);
	});
});

describe("registry reward thresholds", (it) => {
	it("integer bp check: 4 of 5 for a family, 19 of 25 overall", () => {
		expect(neededFor(5, REGISTRY.familyThresholdBp)).toBe(4);
		expect(neededFor(25, REGISTRY.overallThresholdBp)).toBe(19);
		expect(meetsThreshold(3, 5, 7500)).toBe(false);
		expect(meetsThreshold(4, 5, 7500)).toBe(true);
		expect(meetsThreshold(18, 25, 7500)).toBe(false);
		expect(meetsThreshold(19, 25, 7500)).toBe(true);
		expect(meetsThreshold(0, 0, 7500)).toBe(false);
	});
	it("3 of a family earns nothing; 4 earns that family's beam colour only", () => {
		expect(earnedCosmetics(bookWith(firstN(0, 3))).size()).toBe(0);
		const earned = earnedCosmetics(bookWith(firstN(0, 4)));
		expect(earned.size()).toBe(1);
		expect(earned[0]).toBe("beam_scuttlers");
	});
	it("18 models earn no banner; 19 do", () => {
		// 4 from each of the first four pages (16) + 2 from the last = 18: four beams, no banner.
		const models = [...firstN(0, 4), ...firstN(1, 4), ...firstN(2, 4), ...firstN(3, 4), ...firstN(4, 2)];
		expect(models.size()).toBe(18);
		const at18 = earnedCosmetics(bookWith(models));
		expect(at18.includes("banner_registry")).toBe(false);
		expect(at18.size()).toBe(4);
		models.push(firstN(4, 3)[2]);
		const at19 = earnedCosmetics(bookWith(models));
		expect(at19.includes("banner_registry")).toBe(true);
		expect(at19.size()).toBe(5);
	});
});

describe("registry stretch pages grant nothing", (it) => {
	it("every size and variant bit on every model adds no reward beyond the models seen", () => {
		const plain = bookWith(firstN(0, 3));
		const full: RegistryBook = {};
		for (const id of firstN(0, 3)) {
			for (const s of SIZES) for (const v of VARIANTS) recordSeen(full, { model: id, size: s.multiplierBp, variant: v.id });
		}
		expect(full[firstN(0, 1)[0]].sizes).toBe(2 ** SIZES.size() - 1);
		expect(full[firstN(0, 1)[0]].variants).toBe(2 ** VARIANTS.size() - 1);
		expect(earnedCosmetics(full).size()).toBe(earnedCosmetics(plain).size());
		expect(earnedCosmetics(full).size()).toBe(0);
		expect(progressOf(full).seen).toBe(3);
	});
	it("a model seen in many sizes counts once", () => {
		const book: RegistryBook = {};
		for (const s of SIZES) recordSeen(book, { model: "scuttler_rustback", size: s.multiplierBp, variant: "standard" });
		expect(progressOf(book).seen).toBe(1);
	});
});

describe("registry recording", (it) => {
	it("firstOfModel only on the first sighting; size and variant bits accumulate", () => {
		const book: RegistryBook = {};
		const a = recordSeen(book, { model: "walker_hopper", size: 6000, variant: "standard" })!;
		expect(a.firstOfModel).toBe(true);
		expect(a.newSize && a.newVariant).toBe(true);
		const b = recordSeen(book, { model: "walker_hopper", size: 6000, variant: "chrome" })!;
		expect(b.firstOfModel).toBe(false);
		expect(b.newSize).toBe(false);
		expect(b.newVariant).toBe(true);
		expect(book.walker_hopper.sizes).toBe(1); // tiny is bit 0
		expect(book.walker_hopper.variants).toBe(3); // standard bit 0, chrome bit 1
	});
	it("an unknown size or variant still records the model", () => {
		const book: RegistryBook = {};
		const r = recordSeen(book, { model: "orbiter_pip", size: 12345, variant: "gold" })!;
		expect(r.firstOfModel).toBe(true);
		expect(book.orbiter_pip.sizes).toBe(0);
		expect(book.orbiter_pip.variants).toBe(0);
	});
	it("backfill records the bots a save already holds, once", () => {
		const book: RegistryBook = {};
		const bots = {
			b1: { model: "scuttler_rustback", size: 10000, variant: "standard" },
			b2: { model: "scuttler_rustback", size: 8000, variant: "standard" },
			b3: { model: "hauler_dozer", size: 10000, variant: "inverted" },
			b4: { model: "gone_model", size: 10000, variant: "standard" },
		};
		expect(backfill(book, bots)).toBe(2);
		expect(backfill(book, bots)).toBe(0);
		expect(progressOf(book).seen).toBe(2);
		expect(book.scuttler_rustback.sizes).toBe(2 + 4); // small bit 1, standard bit 2
	});
	it("a corrupt mask in a save is read as empty", () => {
		const book: RegistryBook = { scuttler_rustback: { sizes: -3, variants: 0.5 } };
		const r = recordSeen(book, { model: "scuttler_rustback", size: 10000, variant: "standard" })!;
		expect(r.firstOfModel).toBe(false);
		expect(book.scuttler_rustback.sizes).toBe(4);
		expect(book.scuttler_rustback.variants).toBe(1);
	});
	it("normalizeBook drops entries that are not tables, so recording and encoding never throw", () => {
		const loaded = { scuttler_rustback: 5, walker_strider: "x", hauler_dozer: { sizes: 4, variants: 1 } } as unknown;
		const book = normalizeBook(loaded);
		expect(book.scuttler_rustback === undefined).toBe(true);
		expect(book.walker_strider === undefined).toBe(true);
		expect(book.hauler_dozer.sizes).toBe(4);
		expect(recordSeen(book, { model: "scuttler_rustback", size: 10000, variant: "standard" })!.firstOfModel).toBe(true);
		expect(encodeBook(book).size() > 0).toBe(true);
		expect(progressOf(normalizeBook(7)).seen).toBe(0);
		expect(progressOf(normalizeBook(undefined)).seen).toBe(0);
	});
});

describe("settling a book against its save (join and ledger freeze)", (it) => {
	function botsOf(models: ReadonlyArray<string>): Record<string, { model: string; size: number; variant: string }> {
		const bots: Record<string, { model: string; size: number; variant: string }> = {};
		models.forEach((m, i) => (bots[`u${i}`] = { model: m, size: 10000, variant: "standard" }));
		return bots;
	}
	it("a pre-Registry save is backfilled and granted on join", () => {
		const book: RegistryBook = {};
		const state = fresh();
		const granted = settleBook(book, state, botsOf(firstN(0, 4)));
		expect(progressOf(book).seen).toBe(4);
		expect(granted.size()).toBe(1);
		expect(state.equipped.beam).toBe("beam_scuttlers");
	});
	it("a freeze that restores the copy from before the backfill gets the book and its rewards back", () => {
		const bots = botsOf([...firstN(0, 4), ...firstN(1, 2)]);
		// The copy the session kept at open: no registry, no cosmetics yet.
		const restoredBook: RegistryBook = {};
		const restoredState = fresh();
		// After the freeze the handler settles the restored copy against the bots it holds.
		settleBook(restoredBook, restoredState, bots);
		expect(progressOf(restoredBook).seen).toBe(6);
		expect(restoredState.owned.includes("beam_scuttlers")).toBe(true);
		expect(restoredState.equipped.beam).toBe("beam_scuttlers");
		// Without the backfill (the bug), syncRewards alone on the empty book grants nothing.
		const bare = fresh();
		expect(syncRewards(bare, {}).size()).toBe(0);
	});
	it("is idempotent", () => {
		const book: RegistryBook = {};
		const state = fresh();
		const bots = botsOf(firstN(2, 5));
		settleBook(book, state, bots);
		expect(settleBook(book, state, bots).size()).toBe(0);
		expect(state.owned.size()).toBe(1);
	});
});

describe("cosmetics", (it) => {
	it("syncRewards grants earned rewards once and wears them in an empty slot", () => {
		const state = fresh();
		const book = bookWith(firstN(0, 4));
		const granted = syncRewards(state, book);
		expect(granted.size()).toBe(1);
		expect(state.equipped.beam).toBe("beam_scuttlers");
		expect(syncRewards(state, book).size()).toBe(0);
		expect(state.owned.size()).toBe(1);
	});
	it("a second beam colour is owned but does not replace the one worn", () => {
		const state = fresh();
		syncRewards(state, bookWith(firstN(0, 4)));
		syncRewards(state, bookWith([...firstN(0, 4), ...firstN(1, 4)]));
		expect(state.owned.includes("beam_walkers")).toBe(true);
		expect(state.equipped.beam).toBe("beam_scuttlers");
	});
	it("rewards are never taken back when the book shrinks", () => {
		const state = fresh();
		syncRewards(state, bookWith(firstN(0, 4)));
		syncRewards(state, {});
		expect(state.owned.includes("beam_scuttlers")).toBe(true);
	});
	it("equip checks ownership and slot; empty id takes the slot off", () => {
		const state = fresh();
		expect(equip(state, "beam", "beam_walkers").ok).toBe(false);
		state.owned.push("beam_walkers", "banner_registry");
		const wrong = equip(state, "beam", "banner_registry");
		expect(!wrong.ok && wrong.reason === "wrong_slot").toBe(true);
		const ok = equip(state, "beam", "beam_walkers");
		expect(ok.ok && ok.changed).toBe(true);
		expect(equippedIn(state, "beam")?.id).toBe("beam_walkers");
		const again = equip(state, "beam", "beam_walkers");
		expect(again.ok && !again.changed).toBe(true);
		expect(equip(state, "beam", "").ok).toBe(true);
		expect(state.equipped.beam === undefined).toBe(true);
		expect(equippedIn(state, "beam") === undefined).toBe(true);
	});
	it("equippedIn ignores a worn id that is unknown or not owned", () => {
		const state: CosmeticsState = { owned: ["beam_old"], equipped: { beam: "beam_old", banner: "banner_registry" } };
		expect(equippedIn(state, "beam") === undefined).toBe(true);
		expect(equippedIn(state, "banner") === undefined).toBe(true);
	});
	it("normalizeCosmetics repairs a bad saved value", () => {
		const n = normalizeCosmetics({ owned: ["a", 3, "a", "b"], equipped: { beam: 7, banner: "b" } });
		expect(n.owned.size()).toBe(2);
		expect(n.equipped.beam === undefined).toBe(true);
		expect(n.equipped.banner).toBe("b");
		expect(normalizeCosmetics(undefined).owned.size()).toBe(0);
	});
	it("every cosmetic id fits a remote string", () => {
		let ok = true;
		for (const c of COSMETICS) if (c.id.size() > 32) ok = false;
		expect(ok).toBe(true);
	});
});

describe("registry attribute encoding", (it) => {
	it("round-trips a book, positional over the models", () => {
		const book: RegistryBook = {};
		recordSeen(book, { model: "scuttler_rustback", size: 22000, variant: "prototype" });
		recordSeen(book, { model: "driftling_bloom", size: 6000, variant: "standard" });
		const text = encodeBook(book);
		const back = decodeBook(text);
		expect(back.scuttler_rustback.sizes).toBe(book.scuttler_rustback.sizes);
		expect(back.scuttler_rustback.variants).toBe(8);
		expect(back.driftling_bloom.sizes).toBe(1);
		expect(progressOf(back).seen).toBe(2);
		expect(text.split(",").size()).toBe(BOT_MODELS.size());
	});
	it("an empty book encodes to separators only and decodes to nothing", () => {
		expect(progressOf(decodeBook(encodeBook({}))).seen).toBe(0);
	});
	it("malformed text decodes safely", () => {
		expect(progressOf(decodeBook(42)).seen).toBe(0);
		expect(progressOf(decodeBook("x.y,,1")).seen).toBe(0);
		expect(progressOf(decodeBook("1.1")).seen).toBe(1);
	});
	it("owned ids round-trip, unknown ids dropped", () => {
		const state: CosmeticsState = { owned: ["beam_walkers", "nope", "banner_registry"], equipped: {} };
		const back = decodeOwned(encodeOwned(state));
		expect(back.size()).toBe(2);
		expect(back[1]).toBe("banner_registry");
		expect(decodeOwned(undefined).size()).toBe(0);
	});
});
