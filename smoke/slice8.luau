-- Slice 8 smoke test for the TEST place: "First session". Run with scripts/smoke-test.sh after
-- publish-test.sh. A Luau Execution task has no players and runs with elevated capability, so
-- every check requires the modules directly and calls them without a Player. What needs a real
-- player (the character placed at its dock, the guide's upkeep, the client's prompts, beacons,
-- airlock sign and banner) is on the play-test checklist instead.
--   1. The place boots (the server script, or boot() called here).
--   2. The flags, read only once the live config has answered: daily.enabled and
--      decommission.enabled read the live config's override, or false (their defaults) without one.
--   3. The airlock prop stands at the -Z end of the deck: door, status strip and sign parts, a
--      PrimaryPart, a handful of parts only, and nothing of it inside a dock bay.
--   4. Every plot's spawn point stands on solid deck with nothing in the way, faces its dock bay,
--      and has its first-wreck spot clear and outside every bay.
--   5. A scripted wreck held for one user: it is in the wreck feed with ReservedFor, Spawn knows
--      the holder, it has a spawn roll, the lock check refuses another player and allows the
--      holder, and removing it clears the hold.
--   6. The scripted catches roll in the engine: the first catch is the Frosted Rust Scuttler
--      for any seed, its reveal payload round-trips with the mutation on the card line, and the
--      Rare is a Rare.
--   7. The odds viewer data carries the Tutorial bonus label while a scripted catch is ahead.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local Workspace = game:GetService("Workspace")

local BOOT_WAIT_SECONDS = 5
-- The live config (Config_v1) is read after boot; until it answers, flags are the content defaults.
local CONFIG_WAIT_SECONDS = 15
local AIRLOCK_MAX_PARTS = 12
local FAKE_USER = 424242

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

-- Requires a module by path below a root, or records a failure and returns nil.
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

-- Runs a check body in pcall so one broken check cannot hide the others.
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

-- 1. Boot.
section("boot", function()
	local booted = function()
		return ReplicatedStorage:FindFirstChild("WreckFeed") ~= nil
	end
	if waitFor(BOOT_WAIT_SECONDS, booted) then
		print("info: the server script booted the place")
	else
		print("info: no server boot seen; requiring the Boot module directly")
		local Boot = load(serverTs, { "services", "Boot" })
		if Boot then
			local ok, err = pcall(Boot.boot)
			check(ok, "boot() runs without error" .. (if ok then "" else ": " .. tostring(err)))
		end
	end
end)

local onboarding = load(shared, { "content", "generatedOnboarding" })
local generated = load(shared, { "content", "generated" })
local airlock = load(shared, { "tutorial", "airlock" })
local layout = load(shared, { "tutorial", "layout" })
local scripted = load(shared, { "tutorial", "scripted" })
local reveal = load(shared, { "collection", "reveal" })
local odds = load(shared, { "collection", "odds" })
local tables = load(shared, { "collection", "tables" })
local bay = load(shared, { "tow", "bay" })
local contract = load(shared, { "tow", "contract" })
local validation = load(shared, { "towserver", "validation" })
local Flags = load(serverTs, { "services", "Flags" })
local Spawn = load(serverTs, { "services", "Spawn" })
local Collection = load(serverTs, { "services", "Collection" })

local function insideBox(p: Vector3, box): boolean
	return math.abs(p.X - box.centre.x) <= box.halfSize.x
		and math.abs(p.Y - box.centre.y) <= box.halfSize.y
		and math.abs(p.Z - box.centre.z) <= box.halfSize.z
end

local function anyBay(p: Vector3): boolean
	if insideBox(p, bay.CENTRAL_BAY) then
		return true
	end
	for i = 0, generated.DOCK.plotCount - 1 do
		if insideBox(p, bay.plotBay(i)) then
			return true
		end
	end
	return false
end

-- Parts that are not the character's business: the deck, plot decks and see-through markers.
local function blocking(parts: { BasePart }): { string }
	local out = {}
	for _, p in parts do
		if p.CanCollide and p.Transparency < 1 and p.Name ~= "Deck" and p.Name ~= "SpawnLocation" then
			table.insert(out, p:GetFullName())
		end
	end
	return out
end

-- 2. Flags. Read only once the live config has answered (as the slice 16b smoke does): a TEST
-- override can turn daily.enabled on a moment after boot, and an early read would see the default.
section("flags", function()
	local configLoaded = waitFor(CONFIG_WAIT_SECONDS, function()
		return Flags.loaded()
	end)
	print("info: live config " .. (if configLoaded then "loaded" else "not loaded; flags are the content defaults"))
	local overrides = Flags.liveConfig().flags
	for _, name in { "daily.enabled", "decommission.enabled" } do
		local override = overrides[name]
		local want = if override ~= nil then override else false
		print(
			"info: "
				.. name
				.. " is "
				.. tostring(Flags.flag(name))
				.. (if override ~= nil then " (live override)" else " (default)")
		)
		check(
			Flags.flag(name) == want,
			name .. (if override ~= nil then " follows the live config" else " is off by default")
		)
	end
end)

-- 3. The airlock prop.
section("airlock", function()
	local model = Workspace:FindFirstChild(airlock.AIRLOCK_MODEL)
	check(model ~= nil and model:IsA("Model"), "the airlock model exists")
	if not model then
		return
	end
	for _, name in { "Door", "StatusStrip", "Sign" } do
		local p = model:FindFirstChild(name)
		check(p ~= nil and p:IsA("BasePart"), "airlock part " .. name .. " exists")
	end
	check(model.PrimaryPart ~= nil, "the airlock has a PrimaryPart")
	local count = 0
	for _, d in model:GetDescendants() do
		if d:IsA("BasePart") then
			count += 1
			check(not anyBay(d.Position), "airlock part " .. d.Name .. " is outside every dock bay")
		end
	end
	check(count <= AIRLOCK_MAX_PARTS, string.format("the airlock has %d parts (at most %d)", count, AIRLOCK_MAX_PARTS))
	local pivot = model:GetPivot().Position
	check(math.abs(pivot.Z - airlock.AIRLOCK_POSITION.z) < 2, "the airlock stands at the -Z end of the deck")
end)

-- 4. Spawn points and first-wreck spots.
section("spawn points", function()
	local params = OverlapParams.new()
	local down = RaycastParams.new()
	for i = 0, generated.DOCK.plotCount - 1 do
		local pose = layout.spawnPose(i)
		local p = Vector3.new(pose.position.x, pose.position.y, pose.position.z)
		local hit = Workspace:Raycast(p, Vector3.new(0, -10, 0), down)
		check(hit ~= nil and hit.Instance:IsA("BasePart"), string.format("plot %d spawn stands on solid ground", i))
		local inWay =
			blocking(Workspace:GetPartBoundsInBox(CFrame.new(p + Vector3.new(0, 0.5, 0)), Vector3.new(2, 4, 2), params))
		check(
			#inWay == 0,
			string.format("plot %d spawn is clear%s", i, if #inWay == 0 then "" else ": " .. table.concat(inWay, ", "))
		)
		local b = bay.plotBay(i)
		check(pose.facing.z * (b.centre.z - p.Z) > 0, string.format("plot %d spawn faces its dock bay", i))
		local w = layout.firstWreckPosition(pose)
		local wv = Vector3.new(w.x, w.y, w.z)
		check(not anyBay(wv), string.format("plot %d first wreck spot is outside every bay", i))
		check((wv - p).Magnitude <= 7, string.format("plot %d first wreck is about 6 studs ahead", i))
		local drift = layout.rareDriftClear(pose)
		local rest = Vector3.new(drift.to.x, drift.to.y, drift.to.z)
		local from = Vector3.new(drift.from.x, drift.from.y, drift.from.z)
		check(not anyBay(rest) and not anyBay(from), string.format("plot %d Rare drift stays outside every bay", i))
	end
end)

-- 5. A scripted wreck held for one user.
section("held wreck", function()
	local pose = layout.spawnPose(0)
	local at = layout.firstWreckPosition(pose)
	local id = Spawn.spawnScripted(
		{ from = at, to = at, travelSeconds = 0 },
		onboarding.ONBOARDING.firstWreck.wreckType,
		60,
		FAKE_USER
	)
	local feed = ReplicatedStorage:FindFirstChild(contract.WRECK_FEED_FOLDER)
	local entry = feed and feed:FindFirstChild(id)
	check(entry ~= nil, "the held wreck is in the wreck feed")
	check(
		entry ~= nil and entry:GetAttribute(contract.WRECK_ATTR.reservedFor) == FAKE_USER,
		"the feed entry says who holds it"
	)
	check(Spawn.reservedFor(id) == FAKE_USER, "Spawn knows the holder")
	check(Collection.peekRoll(id) ~= nil, "the held wreck has a spawn roll")
	local function lock(other: boolean)
		return validation.validateTowLock({
			wreckPosition = at,
			wreckClaimed = false,
			playerAlreadyTowing = false,
			characterPosition = pose.position,
			reservedForOther = other,
		}, generated.TOW)
	end
	local refused = lock(true)
	check(refused.ok == false and refused.reason == "claimed", "another player's lock is refused (claimed)")
	check(lock(false).ok == true, "the holder's lock passes the check")
	Spawn.removeWreck(id)
	check(Spawn.reservedFor(id) == nil and not Spawn.exists(id), "removing the held wreck clears the hold")
	Collection.discardRoll(id)
end)

-- 6. Scripted catches.
section("scripted catches", function()
	for _, seed in { 0, 1, 99, 2147483646 } do
		local roll = scripted.scriptedRoll("first", seed)
		check(
			roll.model == onboarding.ONBOARDING.firstCatch.model and roll.size == onboarding.ONBOARDING.firstCatch.size,
			"seed " .. seed .. " rolls the scripted first catch"
		)
	end
	local first = scripted.scriptedRoll("first", 5)
	local payload = reveal.parseRevealPayload(reveal.buildRevealPayload({ id = "smoke", roll = first, rateBp = 8000 }))
	check(payload ~= nil, "the first catch's reveal payload round-trips")
	if payload then
		local view = reveal.revealCardView(payload)
		print("info: first catch card line: " .. view.subtitle)
		check(string.find(view.subtitle, "Frosted!", 1, true) ~= nil, "the card line names the Frosted mutation")
	end
	check(scripted.scriptedRoll("rare", 5).rarity == "R", "the scripted Rare is a Rare")
end)

-- 7. Odds viewer label.
section("odds label", function()
	local base = odds.oddsViewerData(tables.baseTables("dock_ring"))
	local data = scripted.tutorialOdds("grab", base)
	check(
		data.label ~= nil and string.find(data.label, scripted.TUTORIAL_BONUS, 1, true) ~= nil,
		"the odds viewer shows the Tutorial bonus label"
	)
	check(scripted.tutorialOdds("done", base) == base, "no label once the guide is done")
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
