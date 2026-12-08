// Collection service (slice 4): rolls every wreck at spawn on the server and keeps the roll until
// the wreck docks or expires. The roll never goes into the wreck feed, so clients learn it only
// from the reveal. Each roll's seed comes from fresh draws of one long-lived Random, never from a
// counter that matches the public wreck id (see the seed source notes in shared/collection/roll.ts).
// Boot starts it before Spawn; Spawn rolls and discards; Fleet takes the roll when the wreck docks.
// Slice 6: rolls use the weather source, so a wreck that spawns during a weather window rolls its
// mutations from that weather's boosted table.
import { SpawnRollBook } from "shared/collection/rollBook";
import { BotRoll, RollSeedSource, createDrawnSeedSource } from "shared/collection/roll";
import { RollTableSource } from "shared/collection/tables";
import type { SpawnZoneId } from "shared/content/generatedCollection";
import { weatherRollTableSource } from "shared/weather/rollSource";

let book: SpawnRollBook | undefined;

export interface CollectionOptions {
	/** Defaults to the weather source: the zone tables plus the mutation table of the weather at spawn. */
	readonly tables?: RollTableSource;
	/** Defaults to serverSeeds(). */
	readonly seeds?: RollSeedSource;
}

/**
 * The live seed source: two draws per seed from one Random kept for the server's lifetime.
 * Random.new() without a seed is assumed (not checked here) to seed itself from an engine entropy
 * source and to keep more hidden state than one 32-bit seed. Either way no seed follows from a
 * counter or the public wreck id, so a client's own reveals no longer give it the next roll by a
 * search over one 32-bit secret.
 */
function serverSeeds(): RollSeedSource {
	const rng = new Random();
	return createDrawnSeedSource(() => rng.NextInteger(0, 2147483646));
}

export function start(options: CollectionOptions = {}): void {
	book = new SpawnRollBook(options.seeds ?? serverSeeds(), options.tables ?? weatherRollTableSource);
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
