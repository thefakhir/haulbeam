// Loads and validates the files in content/. Node only (run by scripts/content.sh).
// Step 1: each file's shape, with the zod schemas in tools/schema/.
// Step 2: rules across fields and files (below). Later slices add their checks here:
// rarity weight sums, caps, references between tables, the economy simulation.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";
import { type Content, contentSchema } from "../tools/schema/content";
import { COLLECTION_FILES, collectionChecks } from "./collection";

/** The content files read so far, by key in Content. */
export const CONTENT_FILES = {
	tow: "tow.json5",
	wrecks: "wrecks.json5",
	...COLLECTION_FILES,
} as const;

export type ValidationResult = { ok: true; content: Content } | { ok: false; errors: string[] };

/** Reads every content file into one object, keyed like Content. Shapes are not checked yet. */
export function readRawContent(contentDir: string): Record<string, unknown> {
	const raw: Record<string, unknown> = {};
	for (const [key, file] of Object.entries(CONTENT_FILES)) {
		const text = readFileSync(join(contentDir, file), "utf8");
		try {
			raw[key] = JSON5.parse<unknown>(text);
		} catch (err) {
			throw new Error(`${file}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
	return raw;
}

/** Validates parsed content. Pure: no disk access, so specs can pass objects straight in. */
export function validateContent(raw: unknown): ValidationResult {
	const parsed = contentSchema.safeParse(raw);
	if (!parsed.success) {
		const errors = parsed.error.issues.map((issue) => {
			const where = issue.path.length > 0 ? issue.path.join(".") : "(root)";
			return `${where}: ${issue.message}`;
		});
		return { ok: false, errors };
	}
	const errors = crossChecks(parsed.data);
	return errors.length > 0 ? { ok: false, errors } : { ok: true, content: parsed.data };
}

/** Reads and validates content/, throwing one error that lists every problem. */
export function loadContent(contentDir: string): Content {
	const result = validateContent(readRawContent(contentDir));
	if (!result.ok) {
		throw new Error(`content is invalid:\n  ${result.errors.join("\n  ")}`);
	}
	return result.content;
}

function crossChecks(content: Content): string[] {
	const errors: string[] = [];
	const { tow } = content;

	if (tow.minWreckMass > tow.maxWreckMass) {
		errors.push(`tow.minWreckMass (${tow.minWreckMass}) is above tow.maxWreckMass (${tow.maxWreckMass})`);
	}
	// The velocity clamp must leave room for a normal tow, or every tow would be clamped.
	if (tow.maxWreckSpeedStudsPerSecond < tow.towSpeedStudsPerSecond) {
		errors.push(
			`tow.maxWreckSpeedStudsPerSecond (${tow.maxWreckSpeedStudsPerSecond}) is below tow.towSpeedStudsPerSecond (${tow.towSpeedStudsPerSecond})`,
		);
	}

	const seen = new Set<string>();
	content.wrecks.wrecks.forEach((wreck, i) => {
		const where = `wrecks.wrecks.${i} (${wreck.id})`;
		if (seen.has(wreck.id)) {
			errors.push(`${where}: duplicate id`);
		}
		seen.add(wreck.id);
		if (wreck.mass < tow.minWreckMass || wreck.mass > tow.maxWreckMass) {
			errors.push(`${where}: mass ${wreck.mass} is outside ${tow.minWreckMass}..${tow.maxWreckMass} (tow.json5)`);
		}
	});
	errors.push(...collectionChecks(content));
	return errors;
}
