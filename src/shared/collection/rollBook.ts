// The server's record of spawn rolls, keyed by wreck id. A wreck is rolled once, when it spawns;
// the roll is taken when the wreck docks (reveal and new Bot) and dropped when it expires.
// Pure: the server service (server/services/Collection) gives it a secret seed source.
// Lives under shared/ only so Lune specs can load it; clients never receive the roll before dock.
import { BotRoll, RollSeedSource, rollBot } from "./roll";
import { RollContext, RollTableSource } from "./tables";

export class SpawnRollBook {
	private readonly rolls = new Map<string, BotRoll>();

	constructor(
		private readonly seeds: RollSeedSource,
		private readonly tables: RollTableSource,
	) {}

	/** Rolls for a new wreck and keeps it. Rolling an id twice keeps the first roll. */
	rollAtSpawn(wreckId: string, context: RollContext): BotRoll {
		const existing = this.rolls.get(wreckId);
		if (existing !== undefined) return existing;
		const roll = rollBot(this.seeds.nextSeed(), this.tables.tablesFor(context));
		this.rolls.set(wreckId, roll);
		return roll;
	}

	peek(wreckId: string): BotRoll | undefined {
		return this.rolls.get(wreckId);
	}

	/** Removes and returns the roll (the wreck docked). Undefined if it was never rolled. */
	take(wreckId: string): BotRoll | undefined {
		const roll = this.rolls.get(wreckId);
		this.rolls.delete(wreckId);
		return roll;
	}

	/** Forgets a wreck that expired without docking. */
	discard(wreckId: string): void {
		this.rolls.delete(wreckId);
	}

	count(): number {
		return this.rolls.size();
	}
}
