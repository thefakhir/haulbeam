-- Slice 15 smoke test for the TEST place: "Beat BOLT-9 for the daily reward". Run with
-- scripts/smoke-test.sh after publish-test.sh. A Luau Execution task has no players, so every
-- check requires the modules directly and calls them without a Player:
--   1. The place boots; the airlock door has its "Enter the Derelict" prompt; the BOLT-9 content
--      (pace, lines, reward tiers, streak tiers, anti-cheat defaults) loaded.
--   2. BOLT-9's time on the stored fallback course: positive, slower than the rooms' floors, and
--      the same as his timeline's end.
--   3. Anti-cheat in the engine: the fallback course's stored routes at walking pace pass every
--      room floor; the same intents at 0.05 s a step are refused as too fast in the first room;
--      a sample over a wall cell is refused after graceSamples samples; the thresholds read the
--      live config (Config_v1 antiCheat overrides, if any, are printed).
--   4. The daily reward on a fresh profile table: paid once through the ledger (source daily),
--      a replay of the same date refused, the Signal armed; a bot with the Signal is Echo first,
--      soulbound, and refused by assertOwnedAndFree (so KZ-4 never buys it).
--   5. After AssetLoader is Ready: bolt9 and collectible_data_chip have templates (loaded meshes
--      once moderation approved them; a fallback is reported but does not fail).
-- What this cannot cover (no real Player): BOLT-9 walking beside a runner, his lines, the
-- results card, the reward on a real finish, the badge, the airlock prompt entering a run, Echo
-- outlines and streak trails. See the play-test checklist in the slice PR.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local Workspace = game:GetService("Workspace")

local BOOT_WAIT_SECONDS = 5
local ART_WAIT_SECONDS = 90
local STEP = 0.25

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
local packages = ReplicatedStorage:WaitForChild("Packages", 5)
assert(shared and serverTs and packages, "compiled game folders are missing")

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
	local airlock = Workspace:FindFirstChild("HaulbeamAirlock")
	local door = airlock and airlock:FindFirstChild("Door")
	local prompt = door and door:FindFirstChild("EnterDerelict")
	check(prompt ~= nil and prompt:IsA("ProximityPrompt"), "the airlock door has its Enter the Derelict prompt")
	local content = load(shared, { "content", "generatedBolt9" })
	if content then
		local b = content.BOLT9
		check(b.pace.parMultiplierBp == 11500, "BOLT-9 runs at par x 1.15")
		check(#b.lines.start > 0 and #b.lines.win > 0 and #b.lines.loss > 0, "BOLT-9 has his lines")
		check(#b.reward.scrapTiers > 0 and b.reward.capScrap > 0, "the reward table loaded")
		check(#b.streakTiers == 4, "four streak stamps")
		print(string.format("info: badge id %d (0: not created yet, nothing is awarded)", b.badgeId))
	end
end)

local Daily = load(serverTs, { "services", "Daily" })
local Grid = load(packages, { "seeded-chunk-grid", "src" })
local Run = load(shared, { "daily", "run" })
local Bolt = load(shared, { "daily", "bolt9" })
local Anti = load(shared, { "daily", "anticheat" })
local Rewards = load(shared, { "daily", "rewards" })
local Signal = load(shared, { "daily", "signal" })
local DateMod = load(shared, { "daily", "date" })
local Schema = load(shared, { "profile", "schema" })
local Consume = load(shared, { "fleet", "consume" })
local Flags = load(serverTs, { "services", "Flags" })
local fallback

section("BOLT-9's time", function()
	fallback = Daily.fallbackCourse()
	local ms = Bolt.boltTimeMs(fallback)
	local tl = Bolt.boltTimeline(fallback)
	local floor = 0
	for _, c in fallback.chunks do
		floor += c.floor * STEP
	end
	check(ms > 0, "BOLT-9 has a time on the fallback course")
	check(ms / 1000 > floor, "he is slower than the rooms' floors")
	check(math.abs(tl.total * 1000 - ms) < 1, "his time is his timeline's end")
	print(string.format("info: BOLT-9 %.1fs, floors %.1fs, par %.1fs", ms / 1000, floor, fallback.par * STEP))
end)

local dirs = { N = { 0, 1 }, S = { 0, -1 }, E = { 1, 0 }, W = { -1, 0 } }

-- Plays rooms 1..last of the fallback course at `step` seconds a step; returns the last outcome.
local function play(run, last: number, step: number)
	local t = 0
	for k = 1, last do
		local chunk = fallback.chunks[k]
		for _, a in Grid.parseRoute(chunk.route) do
			if a.kind == "wait" then
				t += step
				continue
			end
			t += if a.kind == "move" then step else step * 2
			local here = run:cell()
			local d = dirs[a.dir]
			local out = run:intent(a.kind, here.x + d[1], here.y + d[2], t)
			if not out.ok then
				return out
			end
		end
		if k < #fallback.chunks then
			local here = run:cell()
			local out = run:intent("move", here.x, here.y + 1, t)
			if not out.ok then
				return out
			end
		end
	end
	return { ok = true }
end

section("anti-cheat", function()
	local live = Flags.liveConfig()
	local th = Anti.resolveThresholds(live.antiCheat)
	for key, value in live.antiCheat do
		print(string.format("info: Config_v1 antiCheat %s = %s", tostring(key), tostring(value)))
	end
	print(
		string.format(
			"info: thresholds reject %d bp, suspicious %d bp, speed %d, height %d, grace %d",
			th.floorRejectBp,
			th.floorSuspiciousBp,
			th.speedFlagStuds,
			th.heightStuds,
			th.graceSamples
		)
	)
	local honest = Run.DailyRun.new(fallback, 0, th)
	local out = play(honest, #fallback.chunks, STEP)
	check(out.ok and honest:isFinished(), "the stored routes at walking pace pass every room floor")
	check(honest.tooFast == 0, "no room was refused as too fast")
	local fast = Run.DailyRun.new(fallback, 0, th)
	local refused = play(fast, 1, 0.05)
	check(not refused.ok and refused.reason == "too_fast", "the same intents at 0.05 s a step are refused as too fast")
	check(fast.chunk == 0, "and the runner stays in the first room")
	local tracker = Anti.SampleTracker.new()
	local rejected = nil
	for i = 1, th.graceSamples do
		local v = Anti.sampleVerdict(0.5, 0.5, 3, function()
			return false
		end, th)
		rejected = tracker:observe(v, 0, 0, i * 0.1, th).reject
	end
	check(rejected == "wall", "a sample over a wall cell is refused after graceSamples samples")
end)

section("daily reward", function()
	local data = Schema.newProfile()
	data.beamPower = 50
	local today = DateMod.dayOfDateKey("20261209")
	local first = Rewards.claimDailyReward(data, "20261209", today)
	check(first.ok == true, "the first finish of the date pays")
	check(
		data.scrap == Rewards.scrapFor(50) and data.ledger.minted.daily == data.scrap,
		"through the ledger as source daily"
	)
	local again = Rewards.claimDailyReward(data, "20261209", today)
	check(again.ok == false and again.reason == "rewarded", "a replay of the same date is refused")
	check(data.daily.signalPending == true, "the Derelict Signal is armed")
	local bot = Signal.withSignal({
		model = "scuttler_rustback",
		rarity = "C",
		size = 10000,
		muts = { "frosted" },
		variant = "standard",
		bound = false,
		state = "owned",
		origin = "tow",
	})
	check(bot.muts[1] == "echo" and bot.bound == true, "the Signal's bot is Echo first and soulbound")
	data.bots["smoke-echo"] = bot
	local guard = Consume.assertOwnedAndFree(data, "smoke-echo")
	check(
		guard.ok == false and guard.reason == "bound",
		"an Echo bot is refused by assertOwnedAndFree (never sold to KZ-4)"
	)
end)

section("art", function()
	local art = ReplicatedStorage:FindFirstChild("HaulbeamArt")
	local ready = waitFor(ART_WAIT_SECONDS, function()
		return art ~= nil and art:GetAttribute("Ready") == true
	end)
	check(ready, "AssetLoader is Ready")
	for _, key in { "bolt9", "collectible_data_chip" } do
		local t = art and art:FindFirstChild(key)
		check(t ~= nil and t:IsA("Model"), key .. " has a template")
		if t and t:GetAttribute("Fallback") == true then
			print(string.format("info: %s is on its fallback (%s)", key, tostring(t:GetAttribute("FallbackReason"))))
		end
	end
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
