-- Slice 1b smoke test for the TEST place: the art loads, the Dock Ring look is set and the set
-- pieces are placed. Run with scripts/smoke-test.sh after publish-test.sh.
--
-- Like smoke/slice1.luau, it waits for the server's own boot and otherwise requires the Boot
-- module and calls boot() itself. Then it checks:
--   1. ReplicatedStorage.HaulbeamArt becomes Ready, with one template Model per art model key
--      (LoadedCount + FallbackCount = the number of keys). Loaded templates hold MeshParts; a
--      fallback template holds its box and says why. The counts are printed.
--   2. A positive control: AssetService:LoadAssetAsync loads the first uploaded model (the
--      scuttler test upload) with MeshParts, so a fallback above is not a broken loader API.
--   3. Lighting has Atmosphere, Sky, Bloom and ColorCorrection, the sky's six faces are set and
--      its sun and moon are hidden.
--   4. Workspace.DockRingArt has the set pieces and six pads, the on-deck pieces and pads have
--      their Hitbox parts, and the deck has its Textures.
--   5. The part count stays inside a budget (a rough guard against a runaway spawn).
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local AssetService = game:GetService("AssetService")
local Lighting = game:GetService("Lighting")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local Workspace = game:GetService("Workspace")

local BOOT_WAIT_SECONDS = 5
local ART_WAIT_SECONDS = 60
local CONTROL_MODEL_ID = 75301147837982
-- The model keys come from the generated art table in the place (src/shared/generated/art.ts),
-- so this list never drifts from what AssetLoader loads.
local MODEL_KEYS: { string } = {}
do
	local ok, err = pcall(function()
		local ts = ReplicatedStorage:WaitForChild("TS", 10)
		local generated = ts and ts:WaitForChild("generated", 10)
		local artModule = generated and generated:WaitForChild("art", 10)
		assert(artModule and artModule:IsA("ModuleScript"), "ReplicatedStorage.TS.generated.art is missing")
		local art = (require :: any)(artModule)
		for _, key in art.ART_MODEL_KEYS do
			table.insert(MODEL_KEYS, key)
		end
	end)
	if not ok or #MODEL_KEYS == 0 then
		print("SMOKE FAIL: read ART_MODEL_KEYS from the generated art table: " .. tostring(err))
		return false
	end
end
local SET_PIECES = {
	"DockPlatform",
	"SalvageTug",
	"StationChunkA",
	"StationChunkB",
	"AsteroidA",
	"AsteroidB",
	"RingStation",
	"RingedPlanet",
}
local SKY_FACES = { "SkyboxBk", "SkyboxDn", "SkyboxFt", "SkyboxLf", "SkyboxRt", "SkyboxUp" }
-- A rough guard against a runaway spawn, not a content number: no generated table holds it.
local PART_BUDGET = 5000
-- On-deck set pieces that carry an invisible Hitbox part (DockRingArt.ts).
local HITBOX_PIECES = { "DockPlatform", "SalvageTug" }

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

local function countMeshParts(root: Instance): number
	local n = 0
	for _, d in root:GetDescendants() do
		if d:IsA("MeshPart") then
			n += 1
		end
	end
	return n
end

local function artFolder(): Instance?
	return ReplicatedStorage:FindFirstChild("HaulbeamArt")
end

-- Boot, unless the server script already did.
if waitFor(BOOT_WAIT_SECONDS, function()
	return ReplicatedStorage:FindFirstChild("WreckFeed") ~= nil
end) then
	print("info: the server script booted the place")
else
	print("info: no server boot seen; requiring the Boot module directly")
	local ok, err = pcall(function()
		local ts = ServerScriptService:WaitForChild("TS", 5)
		assert(ts, "ServerScriptService.TS is missing")
		local services = ts:WaitForChild("services", 5)
		assert(services, "ServerScriptService.TS.services is missing")
		local bootModule = services:WaitForChild("Boot", 5)
		assert(bootModule and bootModule:IsA("ModuleScript"), "the Boot module is missing")
		local Boot = (require :: any)(bootModule)
		Boot.boot()
	end)
	check(ok, "boot() runs without error" .. (if ok then "" else ": " .. tostring(err)))
end

-- 1. Art templates.
local ready = waitFor(ART_WAIT_SECONDS, function()
	local f = artFolder()
	return f ~= nil and f:GetAttribute("Ready") == true
end)
check(ready, "ReplicatedStorage.HaulbeamArt is Ready")
local folder = artFolder()
if folder then
	local loaded = folder:GetAttribute("LoadedCount")
	local fallback = folder:GetAttribute("FallbackCount")
	print(string.format("info: art loaded %s, fallback %s", tostring(loaded), tostring(fallback)))
	check(
		type(loaded) == "number" and type(fallback) == "number" and loaded + fallback == #MODEL_KEYS,
		"LoadedCount + FallbackCount = " .. #MODEL_KEYS
	)
	check(loaded == #MODEL_KEYS, "every uploaded model loaded (no fallback)")
	for _, key in MODEL_KEYS do
		local t = folder:FindFirstChild(key)
		if t == nil or not t:IsA("Model") then
			fail("template " .. key .. " is a Model")
		elseif t:GetAttribute("Fallback") == true then
			print(string.format("info: %s fell back (%s)", key, tostring(t:GetAttribute("FallbackReason"))))
			check(t:FindFirstChild("fallback_box", true) ~= nil, key .. " fallback has its box")
		else
			local n = countMeshParts(t)
			check(n > 0, string.format("template %s has MeshParts (%d)", key, n))
		end
	end
end

-- 2. Positive control.
local okLoad, loadedModel = pcall(function()
	return AssetService:LoadAssetAsync(CONTROL_MODEL_ID)
end)
check(okLoad and loadedModel ~= nil, "LoadAssetAsync loads the control model")
if okLoad and loadedModel then
	check(countMeshParts(loadedModel) > 0, "the control model has MeshParts")
	loadedModel:Destroy()
end

-- 3. Lighting.
check(Lighting:FindFirstChildWhichIsA("Atmosphere") ~= nil, "Lighting has an Atmosphere")
check(Lighting:FindFirstChildWhichIsA("BloomEffect") ~= nil, "Lighting has a BloomEffect")
check(Lighting:FindFirstChildWhichIsA("ColorCorrectionEffect") ~= nil, "Lighting has a ColorCorrectionEffect")
local sky = Lighting:FindFirstChildWhichIsA("Sky")
check(sky ~= nil, "Lighting has a Sky")
if sky then
	check(sky.CelestialBodiesShown == false, "the sky hides the sun and moon")
	for _, face in SKY_FACES do
		local value = (sky :: any)[face]
		check(type(value) == "string" and string.match(value, "^rbxassetid://%d+$") ~= nil, "sky " .. face .. " is set")
	end
end
local okTech, tech = pcall(function()
	return Lighting.Technology
end)
print("info: Lighting.Technology " .. (if okTech then tostring(tech) else "is not readable from a script"))

-- 4. Set pieces, pads and the deck.
local dressed = waitFor(10, function()
	return Workspace:FindFirstChild("DockRingArt") ~= nil
end)
check(dressed, "Workspace.DockRingArt exists")
local art = Workspace:FindFirstChild("DockRingArt")
if art then
	for _, name in SET_PIECES do
		local piece = art:FindFirstChild(name)
		check(piece ~= nil and piece:IsA("Model"), "set piece " .. name .. " is placed")
	end
	for _, name in HITBOX_PIECES do
		local piece = art:FindFirstChild(name)
		local box = piece and piece:FindFirstChild("Hitbox")
		check(box ~= nil and box:IsA("BasePart") and box.CanCollide, name .. " has a colliding Hitbox")
	end
	local pads = art:FindFirstChild("DockPads")
	check(pads ~= nil and #pads:GetChildren() == 6, "six dock pads")
	if pads then
		for _, pad in pads:GetChildren() do
			check(pad:FindFirstChild("Hitbox") ~= nil, pad.Name .. " has a Hitbox")
		end
	end
end
local world = Workspace:FindFirstChild("HaulbeamWorld")
local deck = world and world:FindFirstChild("Deck")
if deck then
	local textures = 0
	for _, c in deck:GetChildren() do
		if c:IsA("Texture") then
			textures += 1
		end
	end
	check(textures > 0, string.format("the deck has Textures (%d)", textures))
else
	fail("the deck exists")
end

-- 5. Part budget.
local parts = 0
for _, d in Workspace:GetDescendants() do
	if d:IsA("BasePart") then
		parts += 1
	end
end
print(string.format("info: %d parts in Workspace", parts))
check(parts <= PART_BUDGET, "Workspace parts within the budget of " .. PART_BUDGET)

if #failures == 0 then
	print("SMOKE PASS")
end
return #failures == 0
