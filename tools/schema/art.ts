// Zod schema for content/art.json5: the art files the game loads, and their code keys.
// Node only (run by scripts/content.sh through tools/artgen.ts); nothing here ships to Roblox.
import { z } from "zod";

const keySchema = z.string().regex(/^[a-z][A-Za-z0-9_]*$/, "use a letter, then letters, digits or _");

/** A path under art/out/, with no way to climb out of it. */
const outPath = (ext: string) =>
	z
		.string()
		.regex(/^[a-z0-9_-]+(\/[A-Za-z0-9_-]+)*\.[a-z]+$/, "a relative path under art/out/")
		.refine((p) => p.endsWith(ext), `must end in ${ext}`);

export const artEntrySchema = (ext: string) => z.strictObject({ key: keySchema, path: outPath(ext) });

export const artSchema = z.strictObject({
	uploadCreator: z.strictObject({ type: z.enum(["user", "group"]), id: z.number().int().positive() }),
	models: z.array(artEntrySchema(".glb")).min(1),
	images: z.array(artEntrySchema(".png")),
	/** Wreck type id (content/wrecks.json5) -> the model keys its wrecks can look like. */
	wreckLooks: z.record(z.string(), z.array(keySchema).min(1)),
});

export type ArtContent = z.infer<typeof artSchema>;
