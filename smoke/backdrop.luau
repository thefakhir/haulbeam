-- Space backdrop smoke test for the TEST place. Run with scripts/smoke-test.sh after
-- publish-test.sh. The backdrop itself is built on each client (SpaceBackdrop), and a Luau
-- Execution task has no player, so this checks what the server side can see:
--   1. The black hole sprites and every shipped zone's six sky faces have uploaded ids, and the
--      Dock Ring Sky in Lighting uses the Dock Ring faces.
--   2. The backdrop logic runs in the engine: Lite gives the sky alone, the streak cap holds,
--      every debris spot is outside every zone box.
--   3. The client controller is in the place, and after the art loads every model key the far
--      debris clones has a template in ReplicatedStorage.HaulbeamArt.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local Lighting = game:GetService("Lighting")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local StarterPlayer = game:GetService("StarterPlayer")

local ART_WAIT_SECONDS = 90
local DEBRIS_KEYS = {
	"env_station_chunk_a",
	"env_station_chunk_b",
	"env_asteroid_dock",
	"env_asteroid_ice",
	"env_ice_floe",
	"env_asteroid_rust",
}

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

local ServerScriptService = game:GetService("ServerScriptService")

local shared = ReplicatedStorage:WaitForChild("TS", 5)
local serverTs = ServerScriptService:WaitForChild("TS", 5)
assert(shared and serverTs, "compiled game folders are missing")

-- A Luau Execution task may start before (or without) the server script: boot like slice5 does.
section("boot", function()
	local deadline = os.clock() + 5
	while ReplicatedStorage:FindFirstChild("WreckFeed") == nil and os.clock() < deadline do
		task.wait(0.25)
	end
	if ReplicatedStorage:FindFirstChild("WreckFeed") ~= nil then
		print("info: the server script booted the place")
		return
	end
	print("info: no server boot seen; requiring the Boot module directly")
	local Boot = load(serverTs, { "services", "Boot" })
	if Boot then
		local ok, err = pcall(Boot.boot)
		check(ok, "boot() runs without error" .. (if ok then "" else ": " .. tostring(err)))
	end
end)
local art = load(shared, { "generated", "art" })
local zoneLook = load(shared, { "look", "zoneLook" })
local backdrop = load(shared, { "look", "backdrop" })
local zonesContent = load(shared, { "content", "generatedZones" })
local layout = load(shared, { "zones", "layout" })

section("uploaded images", function()
	if not (art and zoneLook and zonesContent) then
		return
	end
	for _, key in { "backdrop_bh_disk", "backdrop_bh_core" } do
		local image = art.ART_IMAGES[key]
		check(image ~= nil and image.assetId > 0, key .. " has an uploaded id")
	end
	for _, zone in zonesContent.ZONE_IDS do
		local id = zonesContent.ZONES[zone].look
		local keys = zoneLook.skyFaceKeys(id)
		local uploaded = 0
		for _, face in zoneLook.SKY_FACES do
			local image = art.ART_IMAGES[keys[face]]
			if image and image.assetId > 0 then
				uploaded += 1
			end
		end
		check(uploaded == 6, id .. " has six uploaded sky faces")
	end
	local sky = Lighting:FindFirstChildWhichIsA("Sky")
	local want = "rbxassetid://" .. tostring(art.ART_IMAGES.sky_dockRing_Bk.assetId)
	-- The server dresses the sky shortly after boot; give it a moment.
	local deadline = os.clock() + 15
	while (sky == nil or sky.SkyboxBk ~= want) and os.clock() < deadline do
		task.wait(0.5)
		sky = Lighting:FindFirstChildWhichIsA("Sky")
	end
	check(sky ~= nil and sky.SkyboxBk == want, "the Dock Ring sky uses the new Bk face")
end)

section("backdrop logic", function()
	if not (backdrop and zonesContent and layout) then
		return
	end
	for _, zone in zonesContent.ZONE_IDS do
		local id = zonesContent.ZONES[zone].look
		local lite = backdrop.backdropLook(id, true)
		check(lite.blackHole == nil and lite.streaks == nil, id .. ": Lite shows the sky alone")
		local full = backdrop.backdropLook(id, false)
		check(full.blackHole ~= nil and full.streaks ~= nil, id .. ": the full look has the black hole and streaks")
		check(
			not backdrop.canStartStreak(full.streaks.maxActive, full.streaks),
			id .. ": no streak starts above the cap"
		)
	end
	local bands = {
		{ zone = "dockRing", keys = { "a" }, zMin = -200, zMax = 200 },
		{ zone = "iceBelt", keys = { "b" }, zMin = 240, zMax = 640 },
		{ zone = "rustMoon", keys = { "c" }, zMin = 680, zMax = 1080 },
	}
	local spots = backdrop.debrisSpots(bands, 6, 7177)
	check(#spots <= backdrop.DEBRIS_MAX, "debris within budget (" .. #spots .. ")")
	local outside = true
	for _, s in spots do
		if layout.zoneAt({ x = s.x, y = s.y, z = s.z }) ~= nil then
			outside = false
		end
	end
	check(outside, "every debris spot is outside every zone box")
end)

section("client controller and debris templates", function()
	local scripts = StarterPlayer:FindFirstChild("StarterPlayerScripts")
	local ts = scripts and scripts:FindFirstChild("TS")
	local controllers = ts and ts:FindFirstChild("controllers")
	check(controllers ~= nil and controllers:FindFirstChild("SpaceBackdrop") ~= nil, "SpaceBackdrop is in the place")
	local folder = ReplicatedStorage:WaitForChild("HaulbeamArt", ART_WAIT_SECONDS)
	check(folder ~= nil, "the art templates folder exists")
	if not folder then
		return
	end
	for _, key in DEBRIS_KEYS do
		local t = folder:WaitForChild(key, 30)
		check(t ~= nil and t:IsA("Model"), "debris template " .. key .. " exists")
	end
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
