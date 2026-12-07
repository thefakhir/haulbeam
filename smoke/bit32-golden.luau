--!strict
-- bit32 golden vectors (day-1 check, item 4).
--
-- Plain Luau with no requires, so the same file runs in Lune (tests/lune/bit32-golden.luau) and,
-- once the TEST universe exists, as an Open Cloud Luau Execution task on Roblox servers.
-- Expected values were computed independently with 32-bit unsigned arithmetic in Python and
-- cover the cases most likely to differ: inputs >= 2^31, negative inputs, inputs >= 2^32,
-- shifts of 32 or more, negative shift amounts, arshift sign fill, rotates, and the 16-bit
-- split multiply that FNV-1a needs (a 32x32 multiply is not exact in a double).
--
-- Prints one line per vector, then "SMOKE PASS" if every vector matched. A wrong vector prints a
-- "SMOKE FAIL: ..." line. Returns two values: true when every vector matched, then a report
-- { passed = number, failed = number, lines = { string } }. scripts/smoke-test.sh (slice 1)
-- passes a task only on a "SMOKE PASS" line, no "SMOKE FAIL" line and a first return value of true.

local TWO32 = 4294967296

-- (a * b) mod 2^32 without losing precision: split a into 16-bit halves.
local function mul32(a: number, b: number): number
	local al = bit32.band(a, 0xFFFF)
	local ah = bit32.rshift(a, 16)
	local lo = (al * b) % TWO32
	local hi = ((ah * b) % 65536) * 65536
	return (lo + hi) % TWO32
end

local function fnv1a(s: string): number
	local h = 0x811C9DC5
	for i = 1, #s do
		h = mul32(bit32.bxor(h, string.byte(s, i)), 0x01000193)
	end
	return h
end

local vectors: { { any } } = {
	{ "band", bit32.band(0xFFFFFFFF, 0x12345678), 0x12345678 },
	{ "band_neg", bit32.band(-1, 0x0F0F0F0F), 0x0F0F0F0F },
	{ "bor", bit32.bor(0x80000000, 1), 0x80000001 },
	{ "bxor", bit32.bxor(0xDEADBEEF, 0xFFFFFFFF), 0x21524110 },
	{ "bxor_neg", bit32.bxor(-2, 1), 0xFFFFFFFF },
	{ "bnot", bit32.bnot(0), 0xFFFFFFFF },
	{ "bnot_neg", bit32.bnot(-1), 0 },
	{ "band_2p32", bit32.band(TWO32 + 5, 7), 5 },
	{ "lshift", bit32.lshift(1, 31), 0x80000000 },
	{ "lshift_32", bit32.lshift(1, 32), 0 },
	{ "lshift_neg", bit32.lshift(0x80, -4), 0x8 },
	{ "rshift", bit32.rshift(0x80000000, 31), 1 },
	{ "rshift_32", bit32.rshift(0xFFFFFFFF, 32), 0 },
	{ "arshift", bit32.arshift(0x80000000, 4), 0xF8000000 },
	{ "arshift_40", bit32.arshift(0x80000000, 40), 0xFFFFFFFF },
	{ "arshift_pos", bit32.arshift(0x40000000, 4), 0x04000000 },
	{ "lrotate", bit32.lrotate(0x80000001, 1), 0x3 },
	{ "rrotate", bit32.rrotate(0x80000001, 1), 0xC0000000 },
	{ "mul32_fnvprime", mul32(0x811C9DC5, 0x01000193), 0x050C5D1F },
	{ "mul32_max", mul32(0xFFFFFFFF, 0xFFFFFFFF), 1 },
	{ "fnv1a_empty", fnv1a(""), 0x811C9DC5 },
	{ "fnv1a_haulbeam", fnv1a("haulbeam"), 0x7DD766E4 },
	{ "fnv1a_date", fnv1a("2026-12-07"), 0xBB1ED669 },
}

local passed, failed = 0, 0
local lines = {}
for _, v in vectors do
	local name, got, want = v[1], v[2], v[3]
	local ok = got == want
	if ok then
		passed += 1
	else
		failed += 1
	end
	local line = string.format("%s %-16s got 0x%08X want 0x%08X", if ok then "ok  " else "SMOKE FAIL:", name, got, want)
	table.insert(lines, line)
	print(line)
end
print(string.format("bit32 golden: %d passed, %d failed", passed, failed))
if failed == 0 then
	print("SMOKE PASS")
end

return failed == 0, { passed = passed, failed = failed, lines = lines }
