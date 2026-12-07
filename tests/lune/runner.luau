--!strict
-- Lune spec runner. Usage (from the repo root, after compiling with tsconfig.spec.json):
--   lune run tests/lune/runner.luau -- tests/specs/formulas.spec.ts [more spec files...]
-- Each spec's compiled module is required through the ts-import-shim; the spec harness
-- (tests/specs/harness.ts) records results, and this runner prints them.
-- Exit code: 0 when every test passed, 1 on any failure or load error, 2 on bad usage.

local fs = require("@lune/fs")
local process = require("@lune/process")

local Shim = require("./ts-import-shim")

local PROJECT_FILE = "test.project.json"
local OUT_DIR = "out-test"
local HARNESS = "./" .. OUT_DIR .. "/tests/specs/harness.luau"

local args = {}
for _, a in process.args do
	if a ~= "--" then
		table.insert(args, a)
	end
end

if #args == 0 then
	print("usage: lune run tests/lune/runner.luau -- <spec file> [spec file...]")
	print("Running every spec at once is not allowed locally; name the files you changed.")
	process.exit(2)
end

-- tests/specs/foo.spec.ts -> ./out-test/tests/specs/foo.spec.luau
local function compiledPath(spec: string): string
	local p = spec
	if string.sub(p, 1, 2) == "./" then
		p = string.sub(p, 3)
	end
	if string.sub(p, 1, #OUT_DIR + 1) ~= OUT_DIR .. "/" then
		p = OUT_DIR .. "/" .. p
	end
	p = string.gsub(p, "%.tsx?$", ".luau")
	return "./" .. p
end

local shim = Shim.new({ projectFile = PROJECT_FILE })
local failed = 0
local passed = 0
local seen = 0

for _, spec in args do
	local file = compiledPath(spec)
	print(`\n{spec}`)
	if not fs.isFile(file) then
		print(`  LOAD ERROR: {file} not found (compile first: scripts/test-file.sh does this)`)
		failed += 1
		continue
	end
	local ok, err = pcall(shim.requireFile, file)
	if not ok then
		print(`  LOAD ERROR: {err}`)
		failed += 1
		continue
	end
	local harness = shim.requireFile(HARNESS)
	local results = harness.getResults()
	if #results == seen then
		print("  LOAD ERROR: the spec recorded no tests")
		failed += 1
	end
	for i = seen + 1, #results do
		local r = results[i]
		if r.ok then
			passed += 1
			print(`  ok    {r.name}`)
		else
			failed += 1
			print(`  FAIL  {r.name}\n        {r.message}`)
		end
	end
	seen = #results
end

print(`\n{passed} passed, {failed} failed`)
process.exit(if failed > 0 then 1 else 0)
