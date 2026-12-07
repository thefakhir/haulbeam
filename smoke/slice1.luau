-- Slice 1 smoke test for the TEST place: boot order and the wreck spawner.
-- Run with scripts/smoke-test.sh after publish-test.sh. Pending keys until the TEST experience
-- and the TEST_PUBLISH key exist.
--
-- Whether server scripts run during a Luau Execution task is not yet known (day-1 item 7), so
-- the script waits briefly for the server's own boot and, if it never ran, requires the Boot
-- module and calls boot() itself. It then checks:
--   1. Players.CharacterAutoLoads is false, so no character loads before the server says so.
--   2. The world is built: the HaulbeamWorld folder with its Deck and Spawn, the DockBay part and
--      the Wrecks folder in Workspace.
--   3. The remotes exist in ReplicatedStorage.Remotes: TowLock, TowDrop, DockClaim, TowEvent.
--   4. A wreck spawns: a Configuration appears in ReplicatedStorage.WreckFeed with its drift
--      spec attributes, and TowedBy is 0.
--   5. No player is marked Ready without a character. A task has no players, so the Ready
--      attribute itself can only be checked in a live play test.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed; smoke-test.sh needs both "SMOKE PASS" and the true return value.

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local Workspace = game:GetService("Workspace")

local BOOT_WAIT_SECONDS = 5
local WRECK_WAIT_SECONDS = 15
local REMOTE_NAMES = { "TowLock", "TowDrop", "DockClaim", "TowEvent" }
local FEED_ATTRIBUTES = { "Seed", "SpawnTime", "From", "To", "TravelSeconds", "Size", "ColorHex" }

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

-- Waits up to `seconds` for `predicate` to return true.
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

local function booted(): boolean
	return ReplicatedStorage:FindFirstChild("WreckFeed") ~= nil
end

-- 1. Precondition for the boot order, checked before anything could spawn a character.
check(Players.CharacterAutoLoads == false, "Players.CharacterAutoLoads is false")

-- Boot, unless the server script already did.
if waitFor(BOOT_WAIT_SECONDS, booted) then
	print("info: the server script booted the place (server scripts run during this task)")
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

-- 2. World.
local world = Workspace:FindFirstChild("HaulbeamWorld")
check(world ~= nil, "Workspace.HaulbeamWorld exists")
if world then
	check(world:FindFirstChild("Deck") ~= nil, "the deck exists")
	local spawn = world:FindFirstChild("Spawn")
	check(spawn ~= nil and spawn:IsA("SpawnLocation"), "the spawn point exists")
end
local bay = Workspace:FindFirstChild("DockBay")
check(bay ~= nil and bay:IsA("BasePart"), "Workspace.DockBay is a part")
local wrecksFolder = Workspace:FindFirstChild("Wrecks")
check(wrecksFolder ~= nil and wrecksFolder:IsA("Folder"), "Workspace.Wrecks folder exists")

-- 3. Remotes.
local remotes = ReplicatedStorage:FindFirstChild("Remotes")
check(remotes ~= nil, "ReplicatedStorage.Remotes exists")
if remotes then
	for _, name in REMOTE_NAMES do
		local remote = remotes:FindFirstChild(name)
		check(remote ~= nil and remote:IsA("RemoteEvent"), "remote " .. name .. " is a RemoteEvent")
	end
end

-- 4. A wreck spawns.
local function firstWreck(): Instance?
	local feed = ReplicatedStorage:FindFirstChild("WreckFeed")
	if not feed then
		return nil
	end
	for _, child in feed:GetChildren() do
		if child:IsA("Configuration") then
			return child
		end
	end
	return nil
end

local spawned = waitFor(WRECK_WAIT_SECONDS, function()
	return firstWreck() ~= nil
end)
check(spawned, "a wreck appears in ReplicatedStorage.WreckFeed")
local wreck = firstWreck()
if wreck then
	check(string.match(wreck.Name, "^w%d+$") ~= nil, "wreck id " .. wreck.Name .. ' is "w" plus digits')
	for _, attribute in FEED_ATTRIBUTES do
		check(wreck:GetAttribute(attribute) ~= nil, "wreck has attribute " .. attribute)
	end
	check(wreck:GetAttribute("TowedBy") == 0, "a new wreck is not towed")
end

-- 5. Ready only after a character.
for _, player in Players:GetPlayers() do
	if player:GetAttribute("Ready") == true then
		check(player.Character ~= nil, player.Name .. " is Ready and has a character")
	end
end

if #failures == 0 then
	print("SMOKE PASS")
end
return #failures == 0
