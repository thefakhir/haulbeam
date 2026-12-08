// @haulbeam/ledger: the per-profile Scrap and bot ledger (PLAN 2.2). Pure: no Roblox services.
// Every mint and burn names its source or sink. Amounts are whole numbers below 2^53.

/** 2^53, the bound every stored amount stays below. */
export const SAFE_LIMIT = 9007199254740992;

/** The ledger book stored in the profile. */
export interface LedgerBook {
	minted: Record<string, number>;
	burned: Record<string, number>;
	xferIn: number;
	xferOut: number;
	escrow: number;
	drift: number;
	botsMinted: number;
	botsBurned: number;
	botsIn: number;
	botsOut: number;
	/**
	 * Bots burned, by named sink (exchange_fill, salvage, ...). Absent in saves from before slice 10
	 * and created at the first named burn; botsBurned stays the total the audit uses.
	 */
	botsBurnedBy?: Record<string, number>;
}

/** The part of a profile the ledger reads and writes. */
export interface LedgerHolder {
	scrap: number;
	ledger: LedgerBook;
}

export function emptyBook(): LedgerBook {
	return {
		minted: {},
		burned: {},
		xferIn: 0,
		xferOut: 0,
		escrow: 0,
		drift: 0,
		botsMinted: 0,
		botsBurned: 0,
		botsIn: 0,
		botsOut: 0,
	};
}

function isWhole(n: number): boolean {
	return n === n && n >= 0 && n < SAFE_LIMIT && n % 1 === 0;
}

function add(book: Record<string, number>, key: string, amount: number): void {
	book[key] = (book[key] ?? 0) + amount;
}

/** Adds Scrap from a named source. Refuses (returns false) for a bad amount or a 2^53 overflow. */
export function mintScrap(holder: LedgerHolder, source: string, amount: number): boolean {
	if (!isWhole(amount) || amount === 0) return false;
	if (!(holder.scrap + amount < SAFE_LIMIT)) return false;
	holder.scrap += amount;
	add(holder.ledger.minted, source, amount);
	return true;
}

/** Spends Scrap into a named sink. Refuses (returns false) for a bad amount or too little Scrap. */
export function burnScrap(holder: LedgerHolder, sink: string, amount: number): boolean {
	if (!isWhole(amount) || amount === 0) return false;
	if (holder.scrap < amount) return false;
	holder.scrap -= amount;
	add(holder.ledger.burned, sink, amount);
	return true;
}

/** Records one new bot. The caller adds it to the profile's bots in the same step. */
export function mintBot(holder: LedgerHolder): void {
	holder.ledger.botsMinted += 1;
}

/**
 * Records one bot destroyed. The caller removes it from the profile's bots in the same step.
 * A named sink is also counted in botsBurnedBy, so the audit can see where bots went.
 */
export function burnBot(holder: LedgerHolder, sink?: string): void {
	holder.ledger.botsBurned += 1;
	if (sink === undefined) return;
	const by = holder.ledger.botsBurnedBy ?? {};
	add(by, sink, 1);
	holder.ledger.botsBurnedBy = by;
}

function sum(book: Record<string, number>): number {
	let total = 0;
	for (const [, amount] of pairs(book)) total += amount;
	return total;
}

export interface Audit {
	/** Actual Scrap held (scrap + escrow) minus what the ledger says it should be. */
	readonly scrapDelta: number;
	/** Actual bot count minus what the ledger says it should be. */
	readonly botDelta: number;
	readonly ok: boolean;
}

/** Checks both invariants. botCount is the number of bots the profile holds. */
export function audit(holder: LedgerHolder, botCount: number): Audit {
	const b = holder.ledger;
	const expectedScrap = sum(b.minted) - sum(b.burned) + b.xferIn - b.xferOut + b.drift;
	const scrapDelta = holder.scrap + b.escrow - expectedScrap;
	const expectedBots = b.botsMinted - b.botsBurned + b.botsIn - b.botsOut;
	const botDelta = botCount - expectedBots;
	return { scrapDelta, botDelta, ok: scrapDelta === 0 && botDelta === 0 };
}

export type Response = "ok" | "small" | "freeze";

/** Largest Scrap gap that counts as small: max(1,000, 1% of the balance). */
export function smallThreshold(balance: number): number {
	return math.max(1000, math.floor(math.abs(balance) / 100));
}

/**
 * What the server does about an audit (PLAN 2.2):
 * - ok: nothing.
 * - small: the Scrap gap is within smallThreshold, there is no bot gap, and this session has
 *   not had a small gap yet. Log it and record it in drift (recordDrift); no freeze.
 * - freeze: anything else. Restore the last good copy, set frozenReason, freeze economy remotes.
 */
export function respond(result: Audit, balance: number, hadSmallThisSession: boolean): Response {
	if (result.ok) return "ok";
	if (result.botDelta !== 0) return "freeze";
	if (hadSmallThisSession) return "freeze";
	return math.abs(result.scrapDelta) <= smallThreshold(balance) ? "small" : "freeze";
}

/** Absorbs a small Scrap gap into drift, so the invariant holds again and the audit can see it. */
export function recordDrift(holder: LedgerHolder, scrapDelta: number): void {
	holder.ledger.drift += scrapDelta;
}
