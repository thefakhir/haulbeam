// packages/ledger: mint and burn through named sources and sinks, both invariants, and the
// thresholded response (small first gap recorded in drift; larger, repeated or bot gaps freeze).
// Run: scripts/test-file.sh tests/specs/ledger.spec.ts
import {
	LedgerHolder,
	SAFE_LIMIT,
	audit,
	burnBot,
	burnScrap,
	emptyBook,
	mintBot,
	mintScrap,
	recordDrift,
	respond,
	smallThreshold,
} from "@haulbeam/ledger";
import { describe, expect } from "./harness";

function holder(): LedgerHolder {
	return { scrap: 0, ledger: emptyBook() };
}

describe("ledger mint and burn", (it) => {
	it("records mints by source and burns by sink", () => {
		const h = holder();
		expect(mintScrap(h, "tow_income", 100)).toBe(true);
		expect(mintScrap(h, "offline", 50)).toBe(true);
		expect(burnScrap(h, "upgrade", 30)).toBe(true);
		expect(h.scrap).toBe(120);
		expect(h.ledger.minted.tow_income).toBe(100);
		expect(h.ledger.minted.offline).toBe(50);
		expect(h.ledger.burned.upgrade).toBe(30);
		expect(audit(h, 0).ok).toBe(true);
	});
	it("refuses bad amounts and overspending without changing anything", () => {
		const h = holder();
		mintScrap(h, "tow_income", 10);
		expect(mintScrap(h, "tow_income", 0)).toBe(false);
		expect(mintScrap(h, "tow_income", -5)).toBe(false);
		expect(mintScrap(h, "tow_income", 1.5)).toBe(false);
		expect(mintScrap(h, "tow_income", 0 / 0)).toBe(false);
		expect(burnScrap(h, "upgrade", 11)).toBe(false);
		expect(h.scrap).toBe(10);
		expect(audit(h, 0).ok).toBe(true);
	});
	it("refuses a mint that would reach 2^53", () => {
		const h = holder();
		expect(mintScrap(h, "x", SAFE_LIMIT - 10)).toBe(true);
		expect(mintScrap(h, "x", 10)).toBe(false);
		expect(h.scrap).toBe(SAFE_LIMIT - 10);
	});
});

describe("ledger invariants", (it) => {
	it("catches Scrap that did not go through the ledger", () => {
		const h = holder();
		mintScrap(h, "tow_income", 100);
		h.scrap += 7;
		const a = audit(h, 0);
		expect(a.ok).toBe(false);
		expect(a.scrapDelta).toBe(7);
	});
	it("counts escrow as held Scrap", () => {
		const h = holder();
		mintScrap(h, "tow_income", 100);
		h.scrap -= 40;
		h.ledger.escrow += 40;
		expect(audit(h, 0).ok).toBe(true);
	});
	it("checks the bot count", () => {
		const h = holder();
		mintBot(h);
		mintBot(h);
		burnBot(h);
		expect(audit(h, 1).ok).toBe(true);
		const a = audit(h, 2);
		expect(a.ok).toBe(false);
		expect(a.botDelta).toBe(1);
	});
	it("drift absorbs a recorded gap", () => {
		const h = holder();
		mintScrap(h, "tow_income", 100);
		h.scrap += 3;
		recordDrift(h, audit(h, 0).scrapDelta);
		expect(audit(h, 0).ok).toBe(true);
		expect(h.ledger.drift).toBe(3);
	});
});

describe("ledger response", (it) => {
	const gap = (scrap: number, bots = 0) => ({ scrapDelta: scrap, botDelta: bots, ok: scrap === 0 && bots === 0 });
	it("is ok when both invariants hold", () => {
		expect(respond(gap(0), 0, false)).toBe("ok");
	});
	it("treats a first gap up to max(1000, 1%) as small", () => {
		expect(smallThreshold(0)).toBe(1000);
		expect(smallThreshold(500000)).toBe(5000);
		expect(respond(gap(1000), 10, false)).toBe("small");
		expect(respond(gap(-1000), 10, false)).toBe("small");
		expect(respond(gap(5000), 500000, false)).toBe("small");
	});
	it("freezes a larger gap, a second gap, or any bot gap", () => {
		expect(respond(gap(1001), 10, false)).toBe("freeze");
		expect(respond(gap(1), 10, true)).toBe("freeze");
		expect(respond(gap(0, 1), 10, false)).toBe("freeze");
		expect(respond(gap(0, -1), 10, false)).toBe("freeze");
	});
});
