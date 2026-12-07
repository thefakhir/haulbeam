// Profile migrations and the forward-schema refusal (PLAN 2.2). Pure: no Roblox services.
// migrations.get(n) turns a schema-n save into a schema n+1 save; they run in order after load.
// Schema 1 is the first, so the table is empty until a later slice bumps it; specs drive the
// runner with test-only steps.

import { LATEST_SCHEMA, ProfileV1 } from "./schema";

export type Migration = (data: Record<string, unknown>) => Record<string, unknown>;

/** The game's migrations: none yet. */
export const MIGRATIONS: ReadonlyMap<number, Migration> = new Map();

export type MigrateResult =
	| { readonly kind: "ok"; readonly data: Record<string, unknown>; readonly fromSchema: number; readonly steps: number }
	| { readonly kind: "future"; readonly schema: number }
	| { readonly kind: "corrupt"; readonly reason: string };

function schemaOf(data: unknown): number | undefined {
	if (!typeIs(data, "table")) return undefined;
	const schema = (data as Record<string, unknown>).schema;
	if (!typeIs(schema, "number") || schema !== schema || schema < 1 || schema % 1 !== 0) return undefined;
	return schema;
}

/**
 * Checks a loaded save and brings it to `latest`. A save newer than `latest` is refused before
 * anything touches it ("future"); the caller ends the session without changing it.
 */
export function migrateProfile(
	raw: unknown,
	latest: number = LATEST_SCHEMA,
	migrations: ReadonlyMap<number, Migration> = MIGRATIONS,
): MigrateResult {
	const from = schemaOf(raw);
	if (from === undefined) return { kind: "corrupt", reason: "missing or bad schema" };
	if (from > latest) return { kind: "future", schema: from };
	let data = raw as Record<string, unknown>;
	let schema = from;
	let steps = 0;
	while (schema < latest) {
		const step = migrations.get(schema);
		if (!step) return { kind: "corrupt", reason: `no migration from schema ${schema}` };
		data = step(data);
		const after = schemaOf(data);
		if (after !== schema + 1) return { kind: "corrupt", reason: `migration from schema ${schema} did not set ${schema + 1}` };
		schema = after;
		steps += 1;
	}
	return { kind: "ok", data, fromSchema: from, steps };
}

/** True when a loaded save is newer than this build understands. */
export function isFutureSchema(raw: unknown, latest: number = LATEST_SCHEMA): boolean {
	const schema = schemaOf(raw);
	return schema !== undefined && schema > latest;
}

export type { ProfileV1 };
