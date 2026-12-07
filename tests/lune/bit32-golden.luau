--!strict
-- Runs smoke/bit32-golden.luau in Lune and exits non-zero on any mismatch.
-- Usage (from the repo root): lune run tests/lune/bit32-golden.luau
local fs = require("@lune/fs")
local luau = require("@lune/luau")
local process = require("@lune/process")

local chunk = luau.load(fs.readFile("smoke/bit32-golden.luau"), { debugName = "smoke/bit32-golden.luau" })
local allPassed, report = chunk()
process.exit(if allPassed == true and report.failed == 0 then 0 else 1)
