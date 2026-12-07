// Collection service (slice 4): rolls every wreck at spawn on the server and keeps the roll until
// the wreck docks or expires. The roll never goes into the wreck feed, so clients learn it only
// from the reveal (see the seed source's known limit in shared/collection/roll.ts).
// Boot starts it before Spawn; Spawn rolls and discards; Fleet takes the roll when the wreck docks.
import { SpawnRollBook } from "shared/collection/rollBook";
import { BotRoll, RollSeedSource, createSeedSource } from "shared/collection/roll";
import { RollTableSource, baseRollTableSource } from "shared/collection/tables";
import type { SpawnZoneId } from "shared/content/generatedCollection";

let book: SpawnRollBook | undefined;

export interface CollectionOptions {
	/** Defaults to the base tables from content. */
	readonly tables?: RollTableSource;
	/** Defaults to a seed source over a fresh per-server secret. */
	readonly seeds?: RollSeedSource;
}

/** A per-server secret, drawn once. Random.new() without a seed uses an entropy source. */
function serverSecret(): number {
	return new Random().NextInteger(1, 2147483646);
}

export function start(options: CollectionOptions = {}): void {
	book = new SpawnRollBook(options.seeds ?? createSeedSource(serverSecret()), options.tables ?? baseRollTableSource);
}

function rolls(): SpawnRollBook {
	if (!book) error("Collection.start has not run");
	return book;
}

/** Call when a wreck spawns. `now` is server time (workspace:GetServerTimeNow()). */
export function rollAtSpawn(wreckId: string, zone: SpawnZoneId, now: number): BotRoll {
	return rolls().rollAtSpawn(wreckId, { zone, now });
}

/** The roll of a live wreck, without taking it (the smoke test checks every wreck has one). */
export function peekRoll(wreckId: string): BotRoll | undefined {
	return rolls().peek(wreckId);
}

/** Call when a wreck docks: returns its roll and forgets it. */
export function takeRoll(wreckId: string): BotRoll | undefined {
	return rolls().take(wreckId);
}

/** Call when a wreck expires without docking. */
export function discardRoll(wreckId: string): void {
	rolls().discard(wreckId);
}
