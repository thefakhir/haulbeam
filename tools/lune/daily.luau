--!strict
-- The Daily Derelict generator, run in Lune on the compiled package (packages/seeded-chunk-grid,
-- built by scripts/build.sh into out/). Game servers never run it.
--
-- Usage (from the repo root; scripts/daily-proof.sh and scripts/daily-publish.sh call it):
--   lune run tools/lune/daily.luau -- proof [--dates N] [--seeds N] [--start YYYYMMDD]
--       The daily proof under the public test salt: the next N dates (default 60) and N seeds
--       (default 1000). Prints par and mechanic-coverage histograms; fails on any fallback, on
--       any template lint error, on a template with no usable room, or on a spec that does not
--       decode. Also fails when the committed fallback course is stale or does not decode.
--   lune run tools/lune/daily.luau -- pool
--       Per-template report: every transform and variant with its par, or why it was left out.
--   lune run tools/lune/daily.luau -- fallback --write
--       Regenerates src/server/daily/fallbackCourse.ts from the templates and the public
--       fallback seed. Commit the result.
--   lune run tools/lune/daily.luau -- publish --out DIR DATE...
--       Real courses for the dates, seeded by publishSeed(DAILY_SALT, date) (a keyed hash, below).
--       DAILY_SALT comes from
--       the environment and is never printed. Writes DIR/<date>.json; prints only per-date
--       status lines with no course details (the course is secret until its day).
--   lune run tools/lune/daily.luau -- publish --test-salt --out DIR DATE...
--       The same with the public test salt (same seed function), for --dry-run without the
--       DAILY_SALT key.
local fs = require("@lune/fs")
local stdio = require("@lune/stdio")
local serde = require("@lune/serde")
local process = require("@lune/process")
local DateTime = require("@lune/datetime")

local Shim = require("../../tests/lune/ts-import-shim")

-- The public test salt. Courses made with it are not secret; real days use DAILY_SALT.
local TEST_SALT = "haulbeam-public-test-salt"
-- The fallback course's public seed text and stored date.
local FALLBACK_SEED_TEXT = "haulbeam-practice-day-v1"
local FALLBACK_DATE = "00000000"
local FALLBACK_FILE = "src/server/daily/fallbackCourse.ts"
local CHUNK_DIR = "content/chunks"
local PACKAGE = "out/packages/seeded-chunk-grid/src/init.luau"
local RNG = "out/packages/rng/src/init.luau"
local LAYOUT = "out/src/shared/daily/layout.luau"

local argv = {}
for _, a in process.args do
	if a ~= "--" then
		table.insert(argv, a)
	end
end
local mode = argv[1]

local function die(msg: string): never
	stdio.ewrite("error: " .. msg .. "\n")
	process.exit(1)
	error("unreachable")
end

if not fs.isFile(PACKAGE) then
	die(`{PACKAGE} not found; run scripts/build.sh first`)
end
local shim = Shim.new({ projectFile = "default.project.json" })
local Grid = shim.requireFile("./" .. PACKAGE)
local Rng = shim.requireFile("./" .. RNG)
local Layout = shim.requireFile("./" .. LAYOUT)

-- Static Parts the server builds for a course (walls with barriers, floors, plates, sockets).
local function partCount(spec: any): number
	return Layout.staticPartCount(Layout.staticBlocks(Layout.courseGrid(spec, Grid.COURSE_WIDTH)))
end

-- Templates, in file-name order (a fixed order: the pool and so every course depend on it).
local function loadTemplates(): ({ any }, { string })
	local names = fs.readDir(CHUNK_DIR)
	table.sort(names)
	local templates, errors = {}, {}
	for _, name in names do
		if string.sub(name, -4) == ".txt" then
			local res = Grid.parseTemplate(fs.readFile(CHUNK_DIR .. "/" .. name), name)
			if res.ok then
				table.insert(templates, res.template)
			else
				table.insert(errors, res.error)
			end
		end
	end
	return templates, errors
end

-- JSON with a fixed key order, so the committed fallback file never changes by accident.
local CHUNK_KEYS = {
	"id",
	"transform",
	"variant",
	"stage",
	"pool",
	"x0",
	"y0",
	"w",
	"h",
	"rows",
	"objects",
	"lasers",
	"required",
	"par",
	"floor",
	"route",
}
local SPEC_KEYS = { "v", "date", "practice", "par", "courseHash", "chunks" }

local function encode(value: any, keys: { string }?): string
	local t = type(value)
	if t == "string" then
		assert(not string.find(value, '["\\%c]'), "string needs escaping")
		return '"' .. value .. '"'
	elseif t == "number" then
		assert(value % 1 == 0, "only integers")
		return string.format("%d", value)
	elseif t == "boolean" then
		return tostring(value)
	elseif t == "table" then
		if keys then
			local parts = {}
			for _, k in keys do
				if value[k] ~= nil then
					table.insert(parts, '"' .. k .. '":' .. encode(value[k]))
				end
			end
			return "{" .. table.concat(parts, ",") .. "}"
		end
		if #value > 0 or next(value) == nil then
			local parts = {}
			for _, v in value do
				if type(v) == "table" and v.kind then
					table.insert(parts, '{"kind":' .. encode(v.kind) .. ',"cell":' .. encode(v.cell) .. "}")
				elseif type(v) == "table" and v.glyph then
					table.insert(
						parts,
						string.format('{"glyph":"%s","period":%d,"on":%d,"phase":%d}', v.glyph, v.period, v.on, v.phase)
					)
				elseif type(v) == "table" and v.id then
					table.insert(parts, encode(v, CHUNK_KEYS))
				else
					table.insert(parts, encode(v))
				end
			end
			return "[" .. table.concat(parts, ",") .. "]"
		end
	end
	error("cannot encode " .. t)
end

local function encodeSpec(spec: any): string
	return encode(spec, SPEC_KEYS)
end

local function utcDate(offsetDays: number, start: string?): string
	local base
	if start then
		base = DateTime.fromUniversalTime({
			year = tonumber(string.sub(start, 1, 4)) :: number,
			month = tonumber(string.sub(start, 5, 6)) :: number,
			day = tonumber(string.sub(start, 7, 8)) :: number,
			hour = 0,
			minute = 0,
			second = 0,
			millisecond = 0,
		})
	else
		base = DateTime.now()
	end
	local dt = DateTime.fromUnixTimestamp(base.unixTimestamp + offsetDays * 86400)
	return dt:formatUniversalTime("%Y%m%d")
end

-- A published day's seed: the first 4 bytes of HMAC-SHA256(salt, date). A keyed hash, not
-- hash32(salt .. date): FNV-1a can be run backwards over the date bytes, so one day's seed (which
-- a search over the public templates can recover from that day's course) would give away the
-- seed of every later day. With HMAC, knowing one day's seed says nothing about another's.
local function publishSeed(salt: string, date: string): number
	return tonumber(string.sub(serde.hmac("sha256", date, salt), 1, 8), 16) :: number
end

local function flag(name: string, default: string?): string?
	for i, a in argv do
		if a == name then
			return argv[i + 1]
		end
	end
	return default
end

local function hasFlag(name: string): boolean
	for _, a in argv do
		if a == name then
			return true
		end
	end
	return false
end

local function buildPool(): any
	local templates, parseErrors = loadTemplates()
	if #parseErrors > 0 then
		for _, e in parseErrors do
			print("template error: " .. e)
		end
		die(`{#parseErrors} template file(s) do not parse`)
	end
	local started = os.clock()
	local pool = Grid.buildPool(templates)
	return pool, templates, os.clock() - started
end

local function fallbackSpec(pool: any): any
	local res = Grid.generateCourse(pool, Rng.hash32(FALLBACK_SEED_TEXT), FALLBACK_DATE, Grid.DEFAULT_RULES, true)
	if not res.ok then
		die("the fallback course could not be generated: " .. res.reason)
	end
	return res.spec
end

local function fallbackFileText(spec: any): string
	return "// The stored Practice Day course, built when a date has no published spec or it cannot be\n"
		.. "// read. Generated by scripts/daily-proof.sh --write-fallback from content/chunks and a public\n"
		.. "// seed; do not edit by hand. It is public, so a Practice Day has no leaderboard.\n"
		.. "export const FALLBACK_COURSE_JSON =\n\t'"
		.. encodeSpec(spec)
		.. "';\n"
end

local function bucket(seconds: number, width: number): string
	local lo = math.floor(seconds / width) * width
	return string.format("%3d-%3ds", lo, lo + width - 1)
end

local function printHistogram(title: string, counts: { [string]: number })
	print(title)
	local keys = {}
	for k in counts do
		table.insert(keys, k)
	end
	table.sort(keys)
	for _, k in keys do
		print(string.format("  %-22s %6d", k, counts[k]))
	end
end

if mode == "pool" then
	local pool, templates, seconds = buildPool()
	for _, e in pool.lintErrors do
		print("LINT  " .. e)
	end
	for _, class in { "easy", "mid", "hard", "setpiece" } do
		for _, c in pool.byClass[class] do
			print(
				string.format(
					"ok    %-18s %-5s v%d  par %3d (%5.1fs)  floor %3d",
					c.template.id,
					c.transform,
					c.variant,
					c.par,
					c.par * 0.25,
					c.floor
				)
			)
		end
	end
	for _, r in pool.rejections do
		print(string.format("skip  %-18s %-5s v%d  %s", r.template, r.transform, r.variant, r.reason))
	end
	print(string.format("%d templates, pool built in %.2fs", #templates, seconds))
	-- Solve time per template, slowest first, to keep the check fast.
	local times = {}
	for _, t in templates do
		local t0 = os.clock()
		for _, tr in t.transforms do
			for v = 0, #t.variants - 1 do
				Grid.evaluateCandidate(t, tr, v)
			end
		end
		table.insert(times, { id = t.id, s = os.clock() - t0 })
	end
	table.sort(times, function(a, b)
		return a.s > b.s
	end)
	for _, e in times do
		print(string.format("time  %-18s %.2fs", e.id, e.s))
	end
	process.exit(if #pool.lintErrors > 0 then 1 else 0)
elseif mode == "fallback" then
	if not hasFlag("--write") then
		die("usage: fallback --write")
	end
	local pool = buildPool()
	local spec = fallbackSpec(pool)
	fs.writeFile(FALLBACK_FILE, fallbackFileText(spec))
	print(`wrote {FALLBACK_FILE} (courseHash {spec.courseHash}, par {spec.par * 0.25}s)`)
elseif mode == "proof" then
	local nDates = tonumber(flag("--dates", "60")) :: number
	local nSeeds = tonumber(flag("--seeds", "1000")) :: number
	local start = flag("--start", nil)
	local pool, templates, poolSeconds = buildPool()
	local failures = 0
	-- The publish seed function against a known HMAC-SHA256 vector (key "key", message "20270101").
	if publishSeed("key", "20270101") ~= 0x65cce8b7 then
		print("FAIL publish seed: HMAC-SHA256 does not match its known vector")
		failures += 1
	end
	for _, e in pool.lintErrors do
		print("FAIL lint: " .. e)
		failures += 1
	end
	-- Every template must give at least one usable room.
	for _, t in templates do
		local any = false
		for _, c in pool.byClass[t.pool] do
			if c.template.id == t.id then
				any = true
			end
		end
		if not any then
			print(`FAIL template {t.id}: no transform or variant is usable`)
			failures += 1
		end
	end
	local parHist, coverage, chunkUse = {}, {}, {}
	local rerolls = 0
	local runs = 0
	local maxParts = 0
	local started = os.clock()
	local function runOne(label: string, seed: number, date: string)
		runs += 1
		local res = Grid.generateCourse(pool, seed, date)
		if not res.ok then
			print(`FAIL {label}: fallback ({res.reason})`)
			failures += 1
			return
		end
		local raw = res.spec
		local decoded = Grid.decodeCourseSpec(raw, date)
		if not decoded.ok then
			print(`FAIL {label}: spec does not decode ({decoded.reason})`)
			failures += 1
			return
		end
		rerolls += res.reroll
		maxParts = math.max(maxParts, partCount(raw))
		local key = bucket(raw.par * 0.25, 15)
		parHist[key] = (parHist[key] or 0) + 1
		local tags = {}
		for _, c in raw.chunks do
			chunkUse[c.id] = (chunkUse[c.id] or 0) + 1
			for _, m in c.required do
				tags[m] = true
			end
			if #c.lasers > 0 then
				tags.laser = true
			end
		end
		for _, m in { "bridge", "socket", "plate", "laser" } do
			if tags[m] then
				coverage[m] = (coverage[m] or 0) + 1
			end
		end
	end
	for i = 0, nDates - 1 do
		local date = utcDate(i, start)
		runOne("date " .. date, Rng.hash32(TEST_SALT .. date), date)
	end
	local seedRng = Rng.Rng.new(Rng.hash32("haulbeam-proof-seeds"))
	for i = 1, nSeeds do
		runOne("seed " .. i, seedRng:nextU32(), "20270101")
	end
	-- The committed fallback course is current and decodes.
	local fallback = fallbackSpec(pool)
	local onDisk = if fs.isFile(FALLBACK_FILE) then fs.readFile(FALLBACK_FILE) else ""
	if onDisk ~= fallbackFileText(fallback) then
		print(`FAIL {FALLBACK_FILE} is stale: run scripts/daily-proof.sh --write-fallback and commit it`)
		failures += 1
	end
	local fbDecoded = Grid.decodeCourseSpec(fallback)
	if not fbDecoded.ok or not fallback.practice then
		print("FAIL the fallback course does not decode as a Practice Day")
		failures += 1
	end
	-- The committed JSON text itself (what servers decode) parses and decodes too.
	local jsonText = string.match(onDisk, "'(.*)'")
	local okJson, parsed = pcall(serde.decode, "json", jsonText or "")
	local fromText = if okJson then Grid.decodeCourseSpec(parsed) else nil
	if not fromText or not fromText.ok then
		print(`FAIL the JSON in {FALLBACK_FILE} does not decode`)
		failures += 1
	end
	local fallbackParts = partCount(fallback)
	maxParts = math.max(maxParts, fallbackParts)
	if maxParts > Layout.COURSE_PART_BUDGET then
		print(`FAIL a course needs {maxParts} static parts; the budget is {Layout.COURSE_PART_BUDGET}`)
		failures += 1
	end
	print(string.format("templates: %d; pool built in %.2fs", #templates, poolSeconds))
	print(
		string.format(
			"static parts: fallback %d, largest course %d (budget %d)",
			fallbackParts,
			maxParts,
			Layout.COURSE_PART_BUDGET
		)
	)
	print(
		string.format(
			"courses: %d (%d dates, %d seeds) in %.2fs; rerolls used: %d",
			runs,
			nDates,
			nSeeds,
			os.clock() - started,
			rerolls
		)
	)
	printHistogram("par histogram (course par, seconds):", parHist)
	printHistogram("mechanic coverage (courses using each):", coverage)
	printHistogram("template use (chunks across all courses):", chunkUse)
	print(string.format("fallback course: courseHash %s, par %.1fs", fallback.courseHash, fallback.par * 0.25))
	if failures > 0 then
		print(`daily proof: FAIL ({failures})`)
		process.exit(1)
	end
	print("daily proof: pass (no fallback)")
elseif mode == "publish" then
	local out = flag("--out", nil)
	if not out then
		die("usage: publish [--test-salt] --out DIR DATE...")
	end
	local salt
	if hasFlag("--test-salt") then
		salt = TEST_SALT
	else
		salt = process.env.DAILY_SALT
		if salt == nil or salt == "" then
			die("DAILY_SALT is not set (use --test-salt for a dry run)")
		end
	end
	local dates = {}
	local skipNext = false
	for i = 2, #argv do
		local a = argv[i]
		if skipNext then
			skipNext = false
		elseif a == "--out" then
			skipNext = true
		elseif a ~= "--test-salt" then
			if not string.match(a, "^%d%d%d%d%d%d%d%d$") then
				die("bad date " .. a)
			end
			table.insert(dates, a)
		end
	end
	local pool = buildPool()
	if #pool.lintErrors > 0 then
		die("templates have lint errors; run the daily proof")
	end
	fs.writeDir(out)
	local failed = 0
	for _, date in dates do
		local res = Grid.generateCourse(pool, publishSeed(salt, date), date)
		if not res.ok then
			-- The salted course is secret: say only that this date failed.
			print(`{date}: FALLBACK (not written)`)
			failed += 1
		else
			local decoded = Grid.decodeCourseSpec(res.spec, date)
			if not decoded.ok then
				print(`{date}: spec does not decode (not written)`)
				failed += 1
			else
				fs.writeFile(out .. "/" .. date .. ".json", encodeSpec(res.spec))
				print(`{date}: ok`)
			end
		end
	end
	process.exit(if failed > 0 then 1 else 0)
else
	die("usage: daily.luau -- proof | pool | fallback --write | publish ...")
end
