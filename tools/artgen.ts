// Art codegen. Node only; run through scripts/content.sh (write) or scripts/content.sh --check.
//
// Reads content/art.json5, the .glb files it names, the asset ids asphalt wrote to art/ids/ and
// the credits in content/generated/credits.json, and writes two files:
//   asphalt.toml                    the upload inputs (exactly the files named in art.json5)
//   src/shared/generated/art.ts     typed tables for the game: per model its parts with their
//                                   material slot and colour, its bounds and its asset id (if
//                                   uploaded); per image its asset id; the wreck looks; credits
// Both are deterministic (fixed order, no timestamps or absolute paths), so --check compares bytes.
//
// Why parse the .glb here: the Roblox importer drops the glTF materials (every MeshPart arrives
// as grey Plastic, art/design/roblox-constraints.md), so the game needs each part's slot and
// colour from somewhere. Reading them from the file avoids guessing from part names.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import JSON5 from "json5";
import { type ArtContent, artSchema } from "./schema/art";

export const ART_GENERATED_PATH = "src/shared/generated/art.ts";
export const ASPHALT_TOML_PATH = "asphalt.toml";
/** Where asphalt writes its own codegen (one .luau per input); we read the ids from there. */
export const ASPHALT_IDS_DIR = "art/ids";
const CREDITS_JSON = "content/generated/credits.json";

const SLOT_BY_MATERIAL: Record<string, string> = {
	HB_Primary: "primary",
	HB_Secondary: "secondary",
	HB_Trim: "trim",
	HB_Glow: "glow",
	HB_Glass: "glass",
};

export interface GlbPart {
	name: string;
	slot: string;
	colorHex: string;
	alpha: number;
}

export interface GlbInfo {
	parts: GlbPart[];
	min: [number, number, number];
	max: [number, number, number];
}

interface GltfJson {
	nodes?: Array<{ name?: string; mesh?: number; translation?: number[]; rotation?: number[]; scale?: number[] }>;
	meshes?: Array<{ primitives: Array<{ attributes: Record<string, number>; material?: number }> }>;
	materials?: Array<{ name?: string; pbrMetallicRoughness?: { baseColorFactor?: number[] } }>;
	accessors?: Array<{ min?: number[]; max?: number[] }>;
}

/** Linear 0..1 -> sRGB 0..255 (the inverse of palette.json's formula). */
function toSrgb8(linear: number): number {
	const c = Math.min(1, Math.max(0, linear));
	const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
	return Math.round(s * 255);
}

function hex(rgb: number[]): string {
	return (
		"#" +
		rgb
			.slice(0, 3)
			.map((v) => toSrgb8(v).toString(16).padStart(2, "0").toUpperCase())
			.join("")
	);
}

/** Reads the JSON chunk of a .glb and returns its parts (one per node) and its bounds. */
export function readGlb(bytes: Buffer, label: string): GlbInfo {
	if (bytes.readUInt32LE(0) !== 0x46546c67) throw new Error(`${label}: not a .glb file`);
	const jsonLength = bytes.readUInt32LE(12);
	const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString("utf8")) as GltfJson;
	const parts: GlbPart[] = [];
	const min: [number, number, number] = [Infinity, Infinity, Infinity];
	const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
	for (const node of gltf.nodes ?? []) {
		if (node.mesh === undefined) continue;
		if (node.rotation !== undefined) throw new Error(`${label}: node ${node.name} is rotated; export with applied transforms`);
		const mesh = gltf.meshes?.[node.mesh];
		if (mesh === undefined || mesh.primitives.length !== 1) {
			throw new Error(`${label}: node ${node.name} must have exactly one primitive (one material slot)`);
		}
		const prim = mesh.primitives[0]!;
		const material = prim.material === undefined ? undefined : gltf.materials?.[prim.material];
		const slot = SLOT_BY_MATERIAL[material?.name ?? ""];
		if (slot === undefined) throw new Error(`${label}: node ${node.name} uses material ${material?.name}, not an HB_ slot`);
		const factor = material?.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
		parts.push({ name: node.name ?? `node${parts.length}`, slot, colorHex: hex(factor), alpha: factor[3] ?? 1 });
		const position = gltf.accessors?.[prim.attributes.POSITION ?? -1];
		if (position?.min === undefined || position.max === undefined) throw new Error(`${label}: no POSITION bounds`);
		const t = node.translation ?? [0, 0, 0];
		const s = node.scale ?? [1, 1, 1];
		for (let i = 0; i < 3; i++) {
			min[i] = Math.min(min[i]!, position.min[i]! * s[i]! + t[i]!);
			max[i] = Math.max(max[i]!, position.max[i]! * s[i]! + t[i]!);
		}
	}
	if (parts.length === 0) throw new Error(`${label}: no mesh nodes`);
	parts.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
	return { parts, min, max };
}

/** Reads asset ids from asphalt's Luau codegen: lines like ["dir/file.glb"] = "rbxassetid://123". */
export function readAsphaltIds(luau: string): Map<string, number> {
	const ids = new Map<string, number>();
	const re = /\[\s*"([^"]+)"\s*\]\s*=\s*"rbxassetid:\/\/(\d+)"|^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*"rbxassetid:\/\/(\d+)"/gm;
	for (let m = re.exec(luau); m !== null; m = re.exec(luau)) {
		const key = m[1] ?? m[3];
		const id = m[2] ?? m[4];
		if (key !== undefined && id !== undefined) ids.set(key, Number(id));
	}
	return ids;
}

export function loadArt(root: string): ArtContent {
	const text = readFileSync(join(root, "content/art.json5"), "utf8");
	const parsed = artSchema.safeParse(JSON5.parse<unknown>(text));
	if (!parsed.success) {
		const errors = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
		throw new Error(`content/art.json5 is invalid:\n  ${errors.join("\n  ")}`);
	}
	const art = parsed.data;
	const keys = new Set<string>();
	for (const e of [...art.models, ...art.images]) {
		if (keys.has(e.key)) throw new Error(`content/art.json5: duplicate key ${e.key}`);
		keys.add(e.key);
		if (!existsSync(join(root, "art/out", e.path))) throw new Error(`content/art.json5: art/out/${e.path} does not exist`);
	}
	const modelKeys = new Set(art.models.map((m) => m.key));
	for (const [wreck, looks] of Object.entries(art.wreckLooks)) {
		for (const k of looks) {
			if (!modelKeys.has(k)) throw new Error(`content/art.json5: wreckLooks.${wreck} names unknown model ${k}`);
		}
	}
	return art;
}

/** asphalt.toml for the files in art.json5. Uploads go only through scripts/assets-sync.sh. */
export function renderAsphaltToml(art: ArtContent): string {
	const glob = (paths: string[]) => `art/out/{${paths.join(",")}}`;
	return [
		"# Generated by tools/artgen.ts from content/art.json5. Do not edit by hand.",
		"# Uploads run only through scripts/assets-sync.sh (ASSETS key, expected price 0).",
		"# asphalt writes asphalt.lock.toml (content hash -> asset id) and art/ids/*.luau.",
		"",
		"[creator]",
		`type = "${art.uploadCreator.type}"`,
		`id = ${art.uploadCreator.id}`,
		"",
		"[codegen]",
		'style = "flat"',
		"",
		"[inputs.models]",
		`path = "${glob(art.models.map((m) => m.path))}"`,
		`output_path = "${ASPHALT_IDS_DIR}"`,
		"",
		"[inputs.images]",
		`path = "${glob(art.images.map((m) => m.path))}"`,
		`output_path = "${ASPHALT_IDS_DIR}"`,
		"bleed = false",
		"",
	].join("\n");
}

interface CreditsJson {
	sections: Array<{ title: string; lines: string[] }>;
}

function fmt(n: number): string {
	return String(Math.round(n * 1000) / 1000);
}

/**
 * A credit line as the game shows it: the same line without web addresses, because the game must
 * not show off-platform links. A bare URL becomes its site name ("https://poly.pizza/m/x" ->
 * "poly.pizza"), a URL in brackets is dropped ("CC BY 3.0 (https://...)" -> "CC BY 3.0"), and so
 * is a website in brackets after an author ("Kenney (www.kenney.nl)" -> "Kenney"). Title, author,
 * licence and modification note stay. The full lines with URLs stay in CREDITS.md and
 * content/generated/credits.json. Throws when a web address would still be left.
 */
export function inGameCreditLine(line: string): string {
	const out = line
		.replace(/\s*\(https?:\/\/[^)\s]*\)/g, "")
		.replace(/https?:\/\/(?:www\.)?([^/\s,)]+)[^\s,)]*/g, "$1")
		.replace(/\s*\((?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\)/g, "")
		.replace(/\s+([.,])/g, "$1");
	if (/:\/\/|www\./.test(out)) throw new Error(`credit line still has a web address: ${out}`);
	return out;
}

/** src/shared/generated/art.ts. */
export function renderArtTs(
	art: ArtContent,
	glbs: Map<string, GlbInfo>,
	ids: Map<string, number>,
	credits: CreditsJson,
): string {
	const out: string[] = [];
	const q = JSON.stringify;
	out.push(
		"// Generated by tools/artgen.ts from content/art.json5, the .glb files, art/ids/ (asset ids",
		"// written by asphalt) and content/generated/credits.json. Do not edit by hand: run",
		"// scripts/content.sh.",
		"",
		"/** The five material slots of the art bible (3.1). */",
		'export type SlotName = "primary" | "secondary" | "trim" | "glow" | "glass";',
		"",
		`export type ArtModelKey = ${art.models.map((m) => q(m.key)).join(" | ")};`,
		`export type ArtImageKey = ${art.images.map((m) => q(m.key)).join(" | ")};`,
		"",
		"/** One mesh object of a model: its slot and its colour from the .glb (sRGB #RRGGBB). */",
		"export interface ArtPart {",
		"\treadonly name: string;",
		"\treadonly slot: SlotName;",
		"\treadonly colorHex: string;",
		"\t/** 1 is opaque. */",
		"\treadonly alpha: number;",
		"}",
		"",
		"export interface ArtModel {",
		"\treadonly key: ArtModelKey;",
		"\t/** Path under art/out/. */",
		"\treadonly path: string;",
		"\t/** Roblox Model asset id, or 0 while it has not been uploaded. */",
		"\treadonly assetId: number;",
		"\treadonly parts: ReadonlyArray<ArtPart>;",
		"\t/** Bounds in the .glb's own axes (studs; +Y up, front toward -Z). */",
		"\treadonly boundsMin: { readonly x: number; readonly y: number; readonly z: number };",
		"\treadonly boundsMax: { readonly x: number; readonly y: number; readonly z: number };",
		"}",
		"",
		"export interface ArtImage {",
		"\treadonly key: ArtImageKey;",
		"\treadonly path: string;",
		"\t/** Roblox Image asset id, or 0 while it has not been uploaded. */",
		"\treadonly assetId: number;",
		"}",
		"",
		"export const ART_MODEL_KEYS: ReadonlyArray<ArtModelKey> = [",
		...art.models.map((m) => `\t${q(m.key)},`),
		"];",
		"",
		"export const ART_MODELS: { readonly [K in ArtModelKey]: ArtModel } = {",
	);
	for (const m of art.models) {
		const g = glbs.get(m.path)!;
		out.push(`\t${m.key}: {`, `\t\tkey: ${q(m.key)},`, `\t\tpath: ${q(m.path)},`, `\t\tassetId: ${ids.get(m.path) ?? 0},`);
		out.push("\t\tparts: [");
		for (const p of g.parts) {
			out.push(`\t\t\t{ name: ${q(p.name)}, slot: ${q(p.slot)}, colorHex: ${q(p.colorHex)}, alpha: ${fmt(p.alpha)} },`);
		}
		out.push("\t\t],");
		out.push(`\t\tboundsMin: { x: ${fmt(g.min[0])}, y: ${fmt(g.min[1])}, z: ${fmt(g.min[2])} },`);
		out.push(`\t\tboundsMax: { x: ${fmt(g.max[0])}, y: ${fmt(g.max[1])}, z: ${fmt(g.max[2])} },`);
		out.push("\t},");
	}
	out.push("};", "", "export const ART_IMAGES: { readonly [K in ArtImageKey]: ArtImage } = {");
	for (const m of art.images) {
		out.push(`\t${m.key}: { key: ${q(m.key)}, path: ${q(m.path)}, assetId: ${ids.get(m.path) ?? 0} },`);
	}
	out.push("};", "", "/** Wreck type id -> the models its wrecks can look like (content/art.json5). */");
	out.push("export const WRECK_LOOKS: { readonly [wreckType: string]: ReadonlyArray<ArtModelKey> } = {");
	for (const [wreck, looks] of Object.entries(art.wreckLooks).sort(([a], [b]) => (a < b ? -1 : 1))) {
		out.push(`\t${wreck}: [${looks.map((k) => q(k)).join(", ")}],`);
	}
	out.push(
		"};",
		"",
		"/**",
		" * Settings -> Credits (generated from art/assets.json by art/src/assets_manifest.py), without web",
		" * addresses; the full lines with links are in CREDITS.md.",
		" */",
	);
	out.push("export const CREDITS: ReadonlyArray<{ readonly title: string; readonly lines: ReadonlyArray<string> }> = [");
	for (const s of credits.sections) {
		out.push("\t{", `\t\ttitle: ${q(s.title)},`, "\t\tlines: [");
		for (const line of s.lines) out.push(`\t\t\t${q(inGameCreditLine(line))},`);
		out.push("\t\t],", "\t},");
	}
	out.push("];", "");
	return out.join("\n");
}

/** Everything artgen writes, as {repo-relative path: text}. */
export function renderAll(root: string): Map<string, string> {
	const art = loadArt(root);
	const glbs = new Map<string, GlbInfo>();
	for (const m of art.models) glbs.set(m.path, readGlb(readFileSync(join(root, "art/out", m.path)), m.path));
	const ids = new Map<string, number>();
	for (const file of ["models.luau", "images.luau"]) {
		const p = join(root, ASPHALT_IDS_DIR, file);
		if (existsSync(p)) for (const [k, v] of readAsphaltIds(readFileSync(p, "utf8"))) ids.set(k, v);
	}
	const credits = JSON.parse(readFileSync(join(root, CREDITS_JSON), "utf8")) as CreditsJson;
	return new Map([
		[ASPHALT_TOML_PATH, renderAsphaltToml(art)],
		[ART_GENERATED_PATH, renderArtTs(art, glbs, ids, credits)],
	]);
}

function main(): void {
	const root = resolve(__dirname, "..");
	const check = process.argv.includes("--check");
	const stale: string[] = [];
	for (const [rel, text] of renderAll(root)) {
		const p = join(root, rel);
		if (check) {
			if (!existsSync(p) || readFileSync(p, "utf8") !== text) stale.push(rel);
		} else {
			writeFileSync(p, text);
		}
	}
	if (stale.length > 0) {
		console.error(`out of date (run scripts/content.sh): ${stale.join(", ")}`);
		process.exit(1);
	}
	console.log(check ? "art codegen is up to date" : `wrote ${ASPHALT_TOML_PATH} and ${ART_GENERATED_PATH}`);
}

if (require.main === module) main();
