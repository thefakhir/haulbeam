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
--   6. Dock bays (fix/tow-toggle-dock): the central DockBay part is the content's bay size, and a
--      dock plot carries its own DockBay part with the box shared/tow/bay gives it.
--   7. Dropped wrecks stay put: in this runtime, WreckTable.rehome leaves a wreck hovering where
--      it was dropped, and a wreck dropped after its lifetime still gets the drop grace.
--   The BEAM toggle, nearest-target picking and the first-time guide need a real player; they
--   are checked in the Studio play test, not here.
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

local function near(a: Vector3, b: Vector3, tolerance: number): boolean
	return (a - b).Magnitude <= tolerance
end

-- 6. Dock bays.
local sharedTs = ReplicatedStorage:WaitForChild("TS", 5)
local content = sharedTs and load(sharedTs, { "content", "generated" })
local bays = sharedTs and load(sharedTs, { "tow", "bay" })
if content and bays and bay and bay:IsA("BasePart") then
	local r = content.TOW.dockBayRadiusStuds
	check(near(bay.Size, Vector3.new(2 * r, 2 * r, 2 * r), 1e-3), "the central DockBay part is the content bay size")
	local Docks = load(ServerScriptService, { "TS", "services", "Docks" })
	if Docks then
		local plot = Docks.plot(0)
		local plotBayPart = plot:FindFirstChild("DockBay")
		local box = bays.plotBay(0)
		check(plotBayPart ~= nil and plotBayPart:IsA("BasePart"), "Plot1 has its own DockBay part")
		if plotBayPart and plotBayPart:IsA("BasePart") then
			local c = box.centre
			check(
				near(plotBayPart.Position, Vector3.new(c.x, c.y, c.z), 1e-3),
				"Plot1's DockBay part sits on its bay box"
			)
			check(plotBayPart.CanCollide == false and plotBayPart.CanQuery == false, "the plot DockBay never collides")
		end
	end
end

-- 7. Dropped wrecks stay put.
local wreckTable = sharedTs and load(sharedTs, { "towserver", "wreckTable" })
local rules = sharedTs and load(sharedTs, { "towserver", "rules" })
if wreckTable and rules then
	local now = 1000
	local clock = {
		now = function()
			return now
		end,
	}
	local look = { amplitude = 3, period = 12 }
	local t = wreckTable.WreckTable.new(7, clock, rules.DOCK_RING_SPAWN, look)
	local w = t:spawn()
	w.towedBy = 1
	now += rules.DOCK_RING_SPAWN.lifetime + 30
	local at = { x = -20, y = 6, z = -45 }
	t:rehome(w.id, at)
	w.towedBy = nil
	local p = t:positionOf(w)
	check(
		near(Vector3.new(p.x, p.y, p.z), Vector3.new(at.x, at.y, at.z), 1e-6),
		"a dropped wreck stays where it was dropped"
	)
	check(#t:removeExpired() == 0, "a wreck dropped after its lifetime is not removed at once")
	now += wreckTable.DROPPED_WRECK_GRACE_SECONDS + 1
	check(#t:removeExpired() == 1, "the dropped wreck expires after the drop grace")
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
