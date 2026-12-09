-- Slice 16a smoke test for the TEST place: "Today's leaderboard". Run with scripts/smoke-test.sh
-- after publish-test.sh. A Luau Execution task has no players, so every check requires the
-- modules directly and calls them without a Player:
--   1. The place boots (DailyCell exists) and the Daily and Leaderboard services load.
--   2. The board rules: map names, buckets, the rank band text; a Practice Day finish reads and
--      writes nothing (a counting store sees no calls).
--   3. The real MemoryStore: on a board for a made-up date (19990101) and a random course hash,
--      with a 120 s expiry (so it never touches a real day's board and is gone two minutes
--      later), three fake user ids post, one improves, one posts slower; the top list is in
--      order, each player has one entry, the histogram moved the improved player's count, and a
--      fourth player's rank band reads from the histogram.
-- What this cannot cover (no real Player): the board on the results card after a real run, the
-- own-row highlight, the scroll list, the card fitting a phone screen. See the play-test
-- checklist in the slice PR.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local HttpService = game:GetService("HttpService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local BOOT_WAIT_SECONDS = 5
local SMOKE_DATE = "19990101"
local SMOKE_TTL = 120

local failures = {}

local function fail(message: string)
	table.insert(failures, message)
	print("SMOKE FAIL: " .. message)
end

local function check(ok: boolean, message: string)
	if ok then
		print("ok: " .. message)
	else
		fail(message)
	end
end

local function waitFor(seconds: number, predicate: () -> boolean): boolean
	local deadline = os.clock() + seconds
	while not predicate() do
		if os.clock() >= deadline then
			return false
		end
		task.wait(0.25)
	end
	return true
end

local function load(root: Instance, path: { string }): any
	local node: Instance? = root
	for _, name in path do
		node = node and node:WaitForChild(name, 5)
	end
	if not node or not node:IsA("ModuleScript") then
		fail("module " .. table.concat(path, ".") .. " is missing")
		return nil
	end
	local ok, result = pcall(require, node)
	if not ok then
		fail("require " .. table.concat(path, ".") .. ": " .. tostring(result))
		return nil
	end
	return result
end

local function section(name: string, body: () -> ())
	print("-- " .. name)
	local ok, err = pcall(body)
	if not ok then
		fail(name .. " threw: " .. tostring(err))
	end
end

local shared = ReplicatedStorage:WaitForChild("TS", 5)
local serverTs = ServerScriptService:WaitForChild("TS", 5)
assert(shared and serverTs, "compiled game folders are missing")

local Daily, Leaderboard, Board

section("boot", function()
	local booted = function()
		local remotes = ReplicatedStorage:FindFirstChild("Remotes")
		return remotes ~= nil and remotes:FindFirstChild("DailyCell") ~= nil
	end
	if not waitFor(BOOT_WAIT_SECONDS, booted) then
		print("info: no server boot seen; requiring the Boot module directly")
		local Boot = load(serverTs, { "services", "Boot" })
		if Boot then
			local ok, err = pcall(Boot.boot)
			check(ok, "boot() runs without error" .. (if ok then "" else ": " .. tostring(err)))
		end
	end
	Daily = load(serverTs, { "services", "Daily" })
	Leaderboard = load(serverTs, { "services", "Leaderboard" })
	Board = load(shared, { "daily", "board" })
	check(Daily ~= nil and Leaderboard ~= nil and Board ~= nil, "the Daily, Leaderboard and board modules load")
end)

section("board rules", function()
	check(Board.boardMapName("20261209", "a1b2c3d4e5") == "daily:20261209:a1b2c3d4", "board map name")
	check(Board.histMapName("20261209") == "dailyHist:20261209", "histogram map name")
	check(Board.bucketOf(195400) == 19 and Board.bucketOf(10 ^ 9) == Board.OVERFLOW_BUCKET, "time buckets")
	check(Board.BOARD_TTL_SECONDS == 108000 and Board.BOARD_TOP == 50, "30 h expiry, top 50")
	check(
		Board.rankBandText({ lo = 81, hi = 100, total = 200, exact = false }) == "Rank #81-#100 of 200 (top 50%)",
		"rank band text"
	)
	local calls = 0
	local counting = {
		sortedMap = function()
			calls += 1
			error("no store on a Practice Day")
		end,
		hashMap = function()
			calls += 1
			error("no store on a Practice Day")
		end,
	}
	local board = Board.DailyBoard.new(counting, {
		now = function()
			return 0
		end,
	})
	local practice = Board.finishOnBoard(
		board,
		{ practice = true, noProfile = false, frozen = false, speedFlagged = false, suspicious = false },
		{ date = SMOKE_DATE, courseHash = "practice", userId = 1, name = "x", timeMs = 200000 }
	)
	check(practice == nil and calls == 0, "a Practice Day finish reads and writes no board")
end)

section("MemoryStore board", function()
	local hash = string.lower(string.sub(string.gsub(HttpService:GenerateGUID(false), "-", ""), 1, 8))
	-- One direct call first, so a MemoryStore that does not answer here shows its own error.
	local okDirect, errDirect = pcall(function()
		return Leaderboard.MEMORY_BOARD_STORE:sortedMap(Board.boardMapName(SMOKE_DATE, hash)).get("1")
	end)
	check(okDirect, "MemoryStore answers" .. (if okDirect then "" else ": " .. tostring(errDirect)))
	local board = Leaderboard.newBoard({ ttlSeconds = SMOKE_TTL, cacheSeconds = 0 })
	print(string.format("info: smoke board %s (expires in %d s)", Board.boardMapName(SMOKE_DATE, hash), SMOKE_TTL))
	local a = board:post(SMOKE_DATE, hash, 9000001, "SmokeA", 200000)
	local b = board:post(SMOKE_DATE, hash, 9000002, "SmokeB", 185000)
	local c = board:post(SMOKE_DATE, hash, 9000003, "SmokeC", 230000)
	check(
		a.ok and b.ok and c.ok,
		"three posts land" .. (if a.ok then "" else " (store errors are printed as leaderboard warnings above)")
	)
	local better = board:post(SMOKE_DATE, hash, 9000003, "SmokeC", 150000)
	local slower = board:post(SMOKE_DATE, hash, 9000001, "SmokeA", 260000)
	check(better.ok and better.improved, "a better time replaces the old one")
	check(slower.ok and not slower.improved and slower.boardMs == 200000, "a slower time keeps the board time")
	local top = board:top(SMOKE_DATE, hash)
	check(top ~= nil and #top == 3, "one entry per player")
	if top and #top == 3 then
		check(
			top[1].userId == 9000003 and top[2].userId == 9000002 and top[3].userId == 9000001,
			"the top list is fastest first"
		)
		check(top[1].timeMs == 150000 and top[1].name == "SmokeC", "entries carry name and time")
	end
	local counts = board:histogram(SMOKE_DATE)
	check(counts ~= nil, "the histogram reads")
	if counts then
		-- Lua arrays start at 1: bucket b is counts[b + 1].
		check(counts[23 + 1] == 0 and counts[15 + 1] >= 1, "the improved player's count moved buckets")
		check(counts[18 + 1] >= 1 and counts[20 + 1] >= 1, "the other two are counted")
	end
	-- Rank of someone outside a full top list comes from the histogram; here the list is short,
	-- so a fourth player's place is exact once they post.
	local view = board:view(SMOKE_DATE, hash, 9000004, nil, "SmokeD")
	check(view.ok and #view.top == 3 and view.band == nil, "a player without a time sees the board and no band")
	board:post(SMOKE_DATE, hash, 9000004, "SmokeD", 190000)
	local mine = board:view(SMOKE_DATE, hash, 9000004, 190000, "SmokeD")
	check(mine.ok and mine.band ~= nil and mine.band.lo == 3 and mine.band.exact, "a posted player gets their rank")
	print("info: " .. table.concat(Board.boardHeadLines(mine), " | "))
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
