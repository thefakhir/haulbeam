-- Slice 11b smoke test for the TEST place: "PhotoStage". Run with scripts/smoke-test.sh after
-- publish-test.sh. A Luau Execution task has no players, so it cannot join with launch data; every
-- check requires the modules directly and calls them without a Player:
--   1. The place boots and the photoStage flag exists in this build.
--   2. The gate refuses outside TEST, with the flag off, for a non-owner and without the launch
--      data, and opens for the owner in this universe with {"photo": 1} (the same function the
--      server calls on each join, with this server's real universe id and creator).
--   3. The stage builds, after the art is Ready (the folder attribute, which this separately
--      required AssetLoader also finds by name): a Model in Workspace streamed per player, outside
--      every zone, with the Strider (Legendary, about 9.9 studs tall, from its uploaded mesh),
--      the Orbiter, the Driftling, two docked bots, the deck strip, the grip attachment and two
--      lights, and a collidable floor under the avatar's mark. Every bot stays within 12 objects.
--      The stage is destroyed at the end.
--   4. A test character (a plain R15-shaped rig built here, since there is no real one) is posed
--      on the avatar mark, anchored, facing three-quarter back.
-- What only a real player can check (the camera, the HUD, the beam, the arm pose, the launch-data
-- link itself) is listed in the slice 11b PR body for the Studio or client play test.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local Workspace = game:GetService("Workspace")

local BOOT_WAIT_SECONDS = 5
local ART_WAIT_SECONDS = 90
local MAX_BOT_OBJECTS = 12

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

section("boot", function()
	local booted = function()
		return ReplicatedStorage:FindFirstChild("WreckFeed") ~= nil
	end
	if not waitFor(BOOT_WAIT_SECONDS, booted) then
		print("info: no server boot seen; requiring the Boot module directly")
		local Boot = load(serverTs, { "services", "Boot" })
		if Boot then
			local ok, err = pcall(Boot.boot)
			check(ok, "boot() runs without error" .. (if ok then "" else ": " .. tostring(err)))
		end
	end
end)

local generated = load(shared, { "content", "generated" })
local stage = load(shared, { "photo", "stage" })
local layout = load(shared, { "zones", "layout" })
local PhotoStage = load(serverTs, { "services", "PhotoStage" })
local AssetLoader = load(serverTs, { "services", "AssetLoader" })
local builder = load(serverTs, { "services", "BotBuilder" })

section("flag", function()
	check(
		generated ~= nil and type(generated.FLAG_DEFAULTS.photoStage) == "boolean",
		"the photoStage flag is in this build"
	)
	print("info: photoStage default " .. tostring(generated and generated.FLAG_DEFAULTS.photoStage))
	check(
		table.find(generated.DEBUG_UNIVERSE_IDS, game.GameId) ~= nil,
		"this universe is a TEST universe in flags.json5"
	)
end)

section("gate", function()
	local owner = if game.CreatorType == Enum.CreatorType.User then game.CreatorId else 0
	local function ctx(over)
		local c = {
			flagOn = true,
			universeId = game.GameId,
			testUniverseIds = generated.DEBUG_UNIVERSE_IDS,
			creatorIsUser = game.CreatorType == Enum.CreatorType.User,
			creatorId = game.CreatorId,
			userId = owner,
			launchData = { photo = 1 },
		}
		for k, v in over do
			c[k] = v
		end
		return c
	end
	check(
		stage.photoStageAllowed(ctx({})) == (game.CreatorType == Enum.CreatorType.User),
		"opens for the owner here with {photo: 1} (when the experience is user-owned)"
	)
	check(not stage.photoStageAllowed(ctx({ universeId = 1 })), "refuses in another universe")
	check(not stage.photoStageAllowed(ctx({ flagOn = false })), "refuses with the flag off")
	check(not stage.photoStageAllowed(ctx({ userId = owner + 1 })), "refuses a non-owner")
	check(not stage.photoStageAllowed(ctx({ launchData = { photo = 0 } })), "refuses without the photo launch data")
end)

section("stage", function()
	-- Wait on the folder's attribute, like the other smokes: this copy of AssetLoader did not run
	-- loadAll, so its own state is empty (it finds the folder by name).
	local ready = waitFor(ART_WAIT_SECONDS, function()
		local f = ReplicatedStorage:FindFirstChild("HaulbeamArt")
		return f ~= nil and f:GetAttribute("Ready") == true
	end)
	check(ready, "the art is Ready")
	check(AssetLoader.isReady(), "AssetLoader sees the Ready art folder from a separate require")
	local model = PhotoStage.buildStage("HaulbeamPhotoStage_smoke")
	check(model:FindFirstChild("pad_dock") ~= nil, "the dock pads are placed from the art templates")
	check(model:FindFirstChild("DeckFallback") == nil, "the deck strip uses dock_platform, not the fallback slabs")
	check(model.Parent == Workspace, "the stage is in Workspace")
	check(model.ModelStreamingMode == Enum.ModelStreamingMode.PersistentPerPlayer, "the stage streams per player")
	local strider = model:FindFirstChild("walker_strider")
	check(strider ~= nil, "the Strider is on the stage")
	if strider then
		local _, size = strider:GetBoundingBox()
		print(
			string.format(
				"info: Strider height %.2f, source %s",
				size.Y,
				tostring(strider:GetAttribute("TemplateSource"))
			)
		)
		check(strider:GetAttribute("Rarity") == "L", "the Strider is Legendary")
		check(strider:GetAttribute("TemplateSource") == "asset-loader", "the Strider is its uploaded mesh")
		check(math.abs(size.Y - stage.PHOTO_LAYOUT.strider.height) < 1.5, "the Strider is about 9.9 studs tall")
	end
	for _, id in { "orbiter_lens", "driftling_jelly", "scuttler_rustback", "walker_stomper" } do
		local bot = model:FindFirstChild(id)
		check(bot ~= nil, id .. " is on the stage")
		if bot then
			check(builder.partCount(bot) <= MAX_BOT_OBJECTS, id .. " is within 12 objects")
		end
	end
	local grip = model:FindFirstChild(stage.PHOTO_GRIP, true)
	check(grip ~= nil and grip:IsA("Attachment"), "the grip attachment is on the Strider")
	check(
		model:FindFirstChild("GoldBounce") ~= nil and model:FindFirstChild("BeamRim") ~= nil,
		"both stage lights exist"
	)
	local floor = model:FindFirstChild("AvatarFloor")
	check(floor ~= nil and floor:IsA("BasePart") and floor.CanCollide, "the avatar's mark has a collidable floor")
	local outside = true
	for _, d in model:GetDescendants() do
		if d:IsA("BasePart") then
			local p = d.Position
			if layout.zoneAt({ x = p.X, y = p.Y, z = p.Z }) ~= nil then
				outside = false
			end
			if not d.Anchored then
				outside = false
			end
		end
	end
	check(outside, "every stage part is anchored and outside every zone")
	print(string.format("info: stage parts %d", builder.partCount(model)))

	-- 4. pose a stand-in character (no real Player in Luau Execution)
	local rig = Instance.new("Model")
	rig.Name = "PhotoSmokeRig"
	local root = Instance.new("Part")
	root.Name = "HumanoidRootPart"
	root.Size = Vector3.new(2, 2, 1)
	root.Parent = rig
	rig.PrimaryPart = root
	local hum = Instance.new("Humanoid")
	hum.RigType = Enum.HumanoidRigType.R15
	hum.HipHeight = 2
	hum.Parent = rig
	rig.Parent = Workspace
	check(PhotoStage.poseCharacter(rig), "poseCharacter accepts an R15 rig")
	local feet = stage.stageToWorld(stage.PHOTO_LAYOUT.avatarFeet)
	check(root.Anchored, "the posed root is anchored")
	check(
		math.abs(root.Position.X - feet.x) < 0.01 and math.abs(root.Position.Y - (feet.y + 3)) < 0.01,
		"the root stands on the avatar mark"
	)
	check(
		stage.onMark({ x = root.Position.X, y = root.Position.Y, z = root.Position.Z }, feet),
		"onMark sees the posed root"
	)
	check(root.CFrame.LookVector.Z < -0.3 and root.CFrame.LookVector.X > 0.3, "the avatar faces three-quarter back")
	rig:Destroy()
	model:Destroy()
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
