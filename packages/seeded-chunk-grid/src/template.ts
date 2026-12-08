// Chunk templates: hand-authored ASCII in content/chunks/*.txt, parsed into a Template.
//
// File format (one chunk per file):
//   # comment lines start with "#" followed by a space, or are empty
//   id: e1_bridge           short id, letters, digits and "_" only
//   pool: easy              easy | mid | hard | setpiece
//   difficulty: 1           1 to 5
//   tags: bridge            comma-separated mechanic tags (none for a set-piece)
//   breather: yes           yes | no: may follow a hard chunk
//   transforms: id, mx      optional: the transforms to try (default: all four, see transform.ts)
//   laser L: 12 6 0         a laser channel: period, on-window, phase (in steps)
//   variant: C 2,3          an alternate start: object kind, column, row counted from the top
//   ---                     then the grid, the north (exit) row first
// Grid glyphs are in grid.ts (GLYPHS), plus "C" (crate) and "B" (battery) at object start cells.
// Pure: no Roblox services.
import { TRANSFORMS, TransformId, isTransformId } from "./transform";
import {
	Grid,
	MAX_CHUNK_HEIGHT,
	MAX_CHUNK_WIDTH,
	MechanicTag,
	MECHANIC_TAGS,
	OBJECT_GLYPHS,
	ObjectKind,
	POOL_CLASSES,
	PoolClass,
	cellIndex,
	kindOf,
} from "./grid";

export interface Variant {
	/** New start cells, in object order (see Template.grid.objects); undefined keeps the default. */
	readonly cells: ReadonlyArray<number | undefined>;
}

export interface Template {
	readonly id: string;
	readonly pool: PoolClass;
	readonly difficulty: number;
	readonly tags: ReadonlyArray<MechanicTag>;
	readonly breather: boolean;
	/** The grid with the default object start cells. */
	readonly grid: Grid;
	/** Alternate object start cells. Variant 0 is always the default. */
	readonly variants: ReadonlyArray<Variant>;
	/** The transforms the generator tries. */
	readonly transforms: ReadonlyArray<TransformId>;
}

export type ParseResult = { readonly ok: true; readonly template: Template } | { readonly ok: false; readonly error: string };

function trim(s: string): string {
	return s.gsub("^%s+", "")[0].gsub("%s+$", "")[0];
}

function isTag(s: string): s is MechanicTag {
	return (MECHANIC_TAGS as ReadonlyArray<string>).includes(s);
}

function isPool(s: string): s is PoolClass {
	return (POOL_CLASSES as ReadonlyArray<string>).includes(s);
}

function objectKindOf(glyph: string): ObjectKind | undefined {
	for (const o of OBJECT_GLYPHS) {
		if (o.glyph === glyph) return o.kind;
	}
	return undefined;
}

function parseInt(s: string): number | undefined {
	const t = trim(s);
	if (t.match("^%-?%d+$")[0] === undefined) return undefined;
	return tonumber(t);
}

/** Parses one template file. `name` is used in error messages. */
export function parseTemplate(text: string, name: string): ParseResult {
	const fail = (msg: string): ParseResult => ({ ok: false, error: `${name}: ${msg}` });
	const lines = text.gsub("\r", "")[0].split("\n");
	const header = new Map<string, string>();
	const lasers = new Array<{ glyph: string; spec: { period: number; on: number; phase: number } }>();
	const variantLines = new Array<string>();
	let i = 0;
	let sawSeparator = false;
	for (; i < lines.size(); i++) {
		const line = trim(lines[i]);
		if (line === "---") {
			sawSeparator = true;
			i++;
			break;
		}
		if (line === "" || line.sub(1, 1) === "#") continue;
		const [key, value] = line.match("^([%w ]+):%s*(.*)$");
		if (key === undefined || value === undefined) return fail(`line ${i + 1}: expected "key: value"`);
		const k = trim(tostring(key));
		const v = trim(tostring(value));
		const [laserGlyph] = k.match("^laser ([LM])$");
		if (laserGlyph !== undefined) {
			const parts = v.split(" ").filter((p) => p !== "");
			if (parts.size() !== 3) return fail(`line ${i + 1}: laser needs "period on phase"`);
			const period = parseInt(parts[0]);
			const on = parseInt(parts[1]);
			const phase = parseInt(parts[2]);
			if (period === undefined || on === undefined || phase === undefined) return fail(`line ${i + 1}: laser numbers`);
			lasers.push({ glyph: tostring(laserGlyph), spec: { period, on, phase } });
		} else if (k === "variant") {
			variantLines.push(v);
		} else {
			if (!["id", "pool", "difficulty", "tags", "breather", "transforms"].includes(k)) return fail(`line ${i + 1}: unknown header "${k}"`);
			if (header.has(k)) return fail(`line ${i + 1}: "${k}" given twice`);
			header.set(k, v);
		}
	}
	if (!sawSeparator) return fail(`no "---" line before the grid`);
	const rows = new Array<string>();
	for (; i < lines.size(); i++) {
		const line = trim(lines[i]);
		if (line === "") continue;
		rows.push(line);
	}
	const height = rows.size();
	if (height === 0) return fail("empty grid");
	const width = rows[0].size();
	if (width > MAX_CHUNK_WIDTH || height > MAX_CHUNK_HEIGHT) {
		return fail(`grid is ${width}x${height}; the most is ${MAX_CHUNK_WIDTH}x${MAX_CHUNK_HEIGHT}`);
	}

	const id = header.get("id");
	if (id === undefined || id.match("^[%w_]+$")[0] === undefined || id.size() > 24) return fail("id missing or not [A-Za-z0-9_]{1,24}");
	const pool = header.get("pool") ?? "";
	if (!isPool(pool)) return fail(`pool must be one of ${POOL_CLASSES.join(", ")}`);
	const difficulty = parseInt(header.get("difficulty") ?? "");
	if (difficulty === undefined || difficulty < 1 || difficulty > 5) return fail("difficulty must be 1 to 5");
	const tags = new Array<MechanicTag>();
	const tagText = header.get("tags") ?? "";
	for (const raw of tagText.split(",")) {
		const t = trim(raw);
		if (t === "" || t === "none") continue;
		if (!isTag(t)) return fail(`unknown tag "${t}"`);
		if (tags.includes(t)) return fail(`tag "${t}" given twice`);
		tags.push(t);
	}
	const transforms = new Array<TransformId>();
	const transformText = header.get("transforms");
	if (transformText === undefined) {
		for (const t of TRANSFORMS) transforms.push(t);
	} else {
		for (const raw of transformText.split(",")) {
			const t = trim(raw);
			if (!isTransformId(t)) return fail(`unknown transform "${t}"`);
			if (!transforms.includes(t)) transforms.push(t);
		}
	}
	const breatherText = header.get("breather") ?? "no";
	if (breatherText !== "yes" && breatherText !== "no") return fail(`breather must be yes or no`);

	// Rows are written north first; the grid stores row 0 = south.
	const cells = new Array<string>(width * height, "#");
	const objects = new Array<{ kind: ObjectKind; cell: number }>();
	for (let r = 0; r < height; r++) {
		const row = rows[r];
		if (row.size() !== width) return fail(`row ${r + 1} is ${row.size()} wide, expected ${width}`);
		const y = height - 1 - r;
		for (let x = 0; x < width; x++) {
			const glyph = row.sub(x + 1, x + 1);
			const objectKind = objectKindOf(glyph);
			const idx = cellIndex(width, x, y);
			if (objectKind !== undefined) {
				cells[idx] = ".";
				objects.push({ kind: objectKind, cell: idx });
			} else if (kindOf(glyph) !== undefined) {
				cells[idx] = glyph;
			} else {
				return fail(`row ${r + 1}: unknown glyph "${glyph}"`);
			}
		}
	}
	// Objects in a fixed order: scan order from the south-west corner.
	objects.sort((a, b) => a.cell < b.cell);

	const variants = new Array<Variant>();
	variants.push({ cells: [] });
	for (const vline of variantLines) {
		const cellsOut = new Array<number | undefined>(objects.size(), undefined);
		const seen = new Map<ObjectKind, number>();
		for (const entry of vline.split(";")) {
			const [glyph, col, row] = trim(entry).match("^([CB])%s+(%d+),(%d+)$");
			if (glyph === undefined || col === undefined || row === undefined) return fail(`variant "${vline}": expected "C col,row"`);
			const kind = objectKindOf(tostring(glyph))!;
			const x = tonumber(col)!;
			const y = height - 1 - tonumber(row)!;
			if (x < 0 || x >= width || y < 0 || y >= height) return fail(`variant "${vline}": cell off the grid`);
			// The n-th "C" in a variant moves the n-th crate.
			const nth = (seen.get(kind) ?? 0) + 1;
			seen.set(kind, nth);
			let count = 0;
			let slot = -1;
			for (let o = 0; o < objects.size(); o++) {
				if (objects[o].kind === kind) {
					count++;
					if (count === nth) slot = o;
				}
			}
			if (slot < 0) return fail(`variant "${vline}": no object ${nth} of kind ${kind}`);
			cellsOut[slot] = cellIndex(width, x, y);
		}
		variants.push({ cells: cellsOut });
	}

	lasers.sort((a, b) => a.glyph < b.glyph);
	return {
		ok: true,
		template: {
			id,
			pool,
			difficulty,
			tags,
			breather: breatherText === "yes",
			grid: { width, height, cells, lasers, objects },
			variants,
			transforms,
		},
	};
}

/** The template's grid with a variant's object start cells. */
export function withVariant(template: Template, variant: number): Grid {
	const v = template.variants[variant];
	if (v === undefined) error(`${template.id}: no variant ${variant}`);
	const objects = template.grid.objects.map((o, i) => ({ kind: o.kind, cell: v.cells[i] ?? o.cell }));
	return { ...template.grid, objects };
}
