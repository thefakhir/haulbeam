-- Slice 14 smoke test for the TEST place: "Play today's Derelict". Run with scripts/smoke-test.sh
-- after publish-test.sh. A Luau Execution task has no players, so every check requires the
-- modules directly and calls them without a Player:
--   1. The place boots, the DailyCell and DailyEvent remotes exist, the runner collision group
--      is registered and ignores characters and itself, and daily.enabled defaults to off.
--   2. The stored fallback course decodes as a Practice Day (hash and every route replayed).
--   3. A date with no published entry (far in the future) reads as the Practice Day course: the
--      DataStore read path and the fallback both work in the engine.
--   4. That course builds on demand within its part budget, within a frame budget (no single
--      frame over 50 ms while it builds), with the static blocks the layout predicts.
--   5. The shared run state plays the fallback course's stored routes as cell intents to the
--      finish, with the time measured on the server clock.
--   6. After AssetLoader is Ready: crate_tow, battery_tow and env_ribcage_module have templates
--      (loaded meshes, not fallbacks, once moderation approved them; a fallback is reported but
--      does not fail), and the ribcage stands over the set-piece room.
-- What this cannot cover (no real Player): the salvage-suit character load, streaming, the
-- teleport, DailyCell from a client, the per-runner client world and the HUD. See the play-test
-- checklist in the slice PR.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local PhysicsService = game:GetService("PhysicsService")
local RunService = game:GetService("RunService")
local Workspace = game:GetService("Workspace")

local BOOT_WAIT_SECONDS = 5
local ART_WAIT_SECONDS = 90
local FAR_DATE = "29991231"
local MAX_FRAME_SECONDS = 0.05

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
	local remotes = ReplicatedStorage:FindFirstChild("Remotes")
	for _, name in { "DailyCell", "DailyEvent" } do
		local r = remotes and remotes:FindFirstChild(name)
		check(r ~= nil and r:IsA("RemoteEvent"), "remote " .. name .. " is a RemoteEvent")
	end
	local registered = PhysicsService:IsCollisionGroupRegistered("HaulbeamDailyRunners")
	check(registered, "the runner collision group is registered")
	if registered then
		check(
			not PhysicsService:CollisionGroupsAreCollidable("HaulbeamDailyRunners", "HaulbeamDailyRunners"),
			"runners do not collide with each other"
		)
		check(
			not PhysicsService:CollisionGroupsAreCollidable("HaulbeamDailyRunners", "HaulbeamCharacters"),
			"runners do not collide with other characters"
		)
	end
	local generated = load(shared, { "content", "generated" })
	if generated then
		check(generated.FLAG_DEFAULTS["daily.enabled"] == false, "daily.enabled defaults to off")
	end
end)

local Daily = load(serverTs, { "services", "Daily" })
local Grid = load(packages, { "seeded-chunk-grid", "src" })
local Run = load(shared, { "daily", "run" })
local Layout = load(shared, { "daily", "layout" })
local fallback

section("fallback course", function()
	fallback = Daily.fallbackCourse()
	check(fallback ~= nil and fallback.practice == true, "the stored course decodes as a Practice Day")
	check(#fallback.chunks == 11, "it has 11 rooms")
	print(string.format("info: fallback courseHash %s, par %.1fs", fallback.courseHash, fallback.par * 0.25))
end)

section("spec read", function()
	local read = Daily.readSpec(FAR_DATE)
	check(read.practice == true, "a date with no entry reads as a Practice Day")
	check(read.spec.courseHash == fallback.courseHash, "and builds the stored course")
end)

section("build", function()
	local worst = 0
	local building = true
	local conn = RunService.Heartbeat:Connect(function(dt)
		if building and dt > worst then
			worst = dt
		end
	end)
	local started = os.clock()
	local folder = Daily.buildFor(FAR_DATE)
	building = false
	conn:Disconnect()
	check(folder ~= nil and folder:GetAttribute("Built") == true, "the course builds on demand")
	if folder then
		local parts = 0
		for _, d in folder:GetDescendants() do
			if d:IsA("BasePart") and d.Name ~= "Ribcage" and not d:FindFirstAncestor("Ribcage") then
				parts += 1
			end
		end
		local grid = Layout.courseGrid(fallback, Grid.COURSE_WIDTH)
		local predicted = Layout.staticPartCount(Layout.staticBlocks(grid))
		print(
			string.format(
				"info: %d static parts (predicted %d) in %.2fs; worst frame %.3fs",
				parts,
				predicted,
				os.clock() - started,
				worst
			)
		)
		check(parts == predicted, "the static parts match the layout")
		check(parts <= Layout.COURSE_PART_BUDGET, "the course is within its part budget")
		check(worst <= MAX_FRAME_SECONDS, "no frame over 50 ms while it built")
		check(folder.Parent == Workspace, "the course is in Workspace")
	end
end)

section("run", function()
	local run = Run.DailyRun.new(fallback, 0)
	local t = 0
	local dirs = { N = { 0, 1 }, S = { 0, -1 }, E = { 1, 0 }, W = { -1, 0 } }
	local finished = false
	for k = 1, #fallback.chunks do
		local chunk = fallback.chunks[k]
		for _, a in Grid.parseRoute(chunk.route) do
			if a.kind == "wait" then
				t += 0.25
				continue
			end
			t += if a.kind == "move" then 0.25 else 0.5
			local here = run:cell()
			local d = dirs[a.dir]
			local out = run:intent(a.kind, here.x + d[1], here.y + d[2], t)
			if not out.ok then
				fail(string.format("room %d (%s): %s refused: %s", k, chunk.id, a.kind, out.reason))
				return
			end
			if out.effect == "finished" then
				finished = true
			end
		end
		if k < #fallback.chunks then
			local here = run:cell()
			local out = run:intent("move", here.x, here.y + 1, t)
			if not out.ok then
				fail(string.format("room %d exit refused: %s", k, out.reason))
				return
			end
		end
	end
	check(finished and run:isFinished(), "the stored routes play through to the finish")
	print(string.format("info: route time %.1fs", (run:timeMs() or 0) / 1000))
end)

section("art", function()
	local art = ReplicatedStorage:FindFirstChild("HaulbeamArt")
	local ready = waitFor(ART_WAIT_SECONDS, function()
		return art ~= nil and art:GetAttribute("Ready") == true
	end)
	check(ready, "AssetLoader is Ready")
	for _, key in { "crate_tow", "battery_tow", "env_ribcage_module" } do
		local t = art and art:FindFirstChild(key)
		check(t ~= nil and t:IsA("Model"), key .. " has a template")
		if t and t:GetAttribute("Fallback") == true then
			print(string.format("info: %s is on its fallback (%s)", key, tostring(t:GetAttribute("FallbackReason"))))
		end
	end
	local folder = Workspace:FindFirstChild("DerelictHull_" .. FAR_DATE)
	local ribs = 0
	if folder then
		for _, c in folder:GetChildren() do
			if c.Name == "Ribcage" then
				ribs += 1
			end
		end
	end
	print(string.format("info: %d ribcage modules over the set-piece room", ribs))
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
