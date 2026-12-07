-- Slice 12 smoke test for the TEST place: "Salvage Drive". Run with scripts/smoke-test.sh after
-- publish-test.sh. A Luau Execution task has no players, so it drives the server's Drive module
-- with made-up user ids and names (Drive.addTow takes a userId and a display name for this reason):
--   1. The place boots; ReplicatedStorage.HaulbeamDrive carries Points, Target, StormEndsAt,
--      StormOddsBp and Names, and the target is the solo target (no players here count as one).
--   2. The beacon mast stands at its content position, within 12 parts, with a glow lamp, and
--      after the art loads it is the uploaded beacon_mast mesh.
--   3. Filling the meter: each tow adds one point; the filling tow starts a 5-minute Bonus Storm,
--      the attributes follow, the names are on the beacon list (most tows first), tows during the
--      storm do not count, and the mutation odds multiplier is x2 only during the storm.
--   4. The storm on a mutation table keeps exactly 10,000 bp (base and weather-boosted fixtures).
--   5. The reward: the "drive" source mints through the ledger and the audit holds.
-- What it cannot cover (no real Player): the reward reaching a real contributor, the dock-claim
-- hook in Dock.ts, the HUD meter and the beacon's names and sparks on a client. The Windows play
-- test covers those.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local Workspace = game:GetService("Workspace")

local BOOT_WAIT_SECONDS = 5
local ART_WAIT_SECONDS = 90
local MAX_PROP_PARTS = 12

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
local packages = ReplicatedStorage:WaitForChild("Packages", 5)
local serverTs = ServerScriptService:WaitForChild("TS", 5)
assert(shared and serverTs, "compiled game folders are missing")

section("boot", function()
	local booted = function()
		return ReplicatedStorage:FindFirstChild("HaulbeamDrive") ~= nil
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

local driveContent = load(shared, { "content", "generatedDrive" })
local contract = load(shared, { "drive", "contract" })
local storm = load(shared, { "drive", "storm" })
local meterModule = load(shared, { "drive", "meter" })
local schema = load(shared, { "profile", "schema" })
local Drive = load(serverTs, { "services", "Drive" })
local ledger = load(packages, { "ledger", "src" })

local function attr(name: string): any
	local folder = ReplicatedStorage:FindFirstChild("HaulbeamDrive")
	return folder and folder:GetAttribute(name)
end

-- 1. The replicated drive state.
section("drive state", function()
	if not (driveContent and contract) then
		return
	end
	local DRIVE = driveContent.DRIVE
	local A = contract.DRIVE_ATTR
	check(ReplicatedStorage:FindFirstChild("HaulbeamDrive") ~= nil, "ReplicatedStorage.HaulbeamDrive exists")
	for _, key in { "points", "target", "stormEndsAt", "stormOddsBp", "names" } do
		check(attr(A[key]) ~= nil, "attribute " .. A[key] .. " is set")
	end
	check(attr(A.target) == DRIVE.soloTargetTows, "with no players the target is the solo target")
	check(attr(A.stormOddsBp) == 20000, "the storm doubles mutation odds")
	check(DRIVE.storm.durationSeconds == 300, "the storm lasts 5 minutes")
end)

-- 2. The beacon mast.
section("beacon", function()
	if not (driveContent and contract) then
		return
	end
	local beacon = Workspace:FindFirstChild(contract.BEACON_NAME)
	check(beacon ~= nil and beacon:IsA("Model"), "the beacon mast is in Workspace")
	local ready = waitFor(ART_WAIT_SECONDS, function()
		local f = ReplicatedStorage:FindFirstChild("HaulbeamArt")
		local b = Workspace:FindFirstChild(contract.BEACON_NAME)
		return f ~= nil
			and f:GetAttribute("Ready") == true
			and b ~= nil
			and b:GetAttribute("TemplateSource") ~= "primitive"
	end)
	check(ready, "after the art loads the beacon is the uploaded beacon_mast mesh")
	beacon = Workspace:FindFirstChild(contract.BEACON_NAME)
	if not beacon then
		return
	end
	print("info: beacon template source " .. tostring(beacon:GetAttribute("TemplateSource")))
	local parts, glow = 0, 0
	for _, d in beacon:GetDescendants() do
		if d:IsA("BasePart") then
			parts += 1
			if d:GetAttribute("Slot") == "glow" then
				glow += 1
			end
		end
	end
	check(parts >= 1 and parts <= MAX_PROP_PARTS, string.format("the beacon has %d parts (at most 12)", parts))
	check(glow >= 1, "the beacon has a glow lamp")
	local p = driveContent.DRIVE.beaconPosition
	check(
		(beacon:GetPivot().Position - Vector3.new(p.x, p.y, p.z)).Magnitude < 0.01,
		"the beacon stands at its content position"
	)
	check(beacon.ModelStreamingMode == Enum.ModelStreamingMode.Persistent, "the beacon is persistent for streaming")
end)

-- 3. Filling the meter through the server module.
section("fill", function()
	if not (Drive and contract and driveContent) then
		return
	end
	local A = contract.DRIVE_ATTR
	local target = attr(A.target)
	check(Drive.stormActive() == false, "no storm before the meter fills")
	check(Drive.mutationOddsBp() == 10000, "odds x1 before the storm")
	local before = attr(A.points)
	check(Drive.addTow(-101, "SmokeA") == true, "a tow counts")
	check(attr(A.points) == before + 1, "a tow adds one point")
	for i = before + 2, target - 1 do
		Drive.addTow(if i % 2 == 0 then -101 else -102, if i % 2 == 0 then "SmokeA" else "SmokeB")
	end
	check(Drive.stormActive() == false, "no storm one tow short of the target")
	Drive.addTow(-101, "SmokeA")
	check(Drive.stormActive() == true, "the filling tow starts the storm")
	check(Drive.mutationOddsBp() == 20000, "odds x2 during the storm")
	local ends = attr(A.stormEndsAt)
	local left = ends - Workspace:GetServerTimeNow()
	check(left > 290 and left <= 300, string.format("StormEndsAt is about 5 minutes ahead (%.1f s)", left))
	local names = contract.decodeNames(attr(A.names))
	check(names[1] == "SmokeA", "the top contributor is first on the beacon")
	check(table.find(names, "SmokeB") ~= nil, "every contributor is on the beacon")
	check(Drive.addTow(-103, "SmokeC") == false, "a tow during the storm does not count")
	check(table.find(contract.decodeNames(attr(A.names)), "SmokeC") == nil, "a storm tow does not add a name")
end)

-- 4. The storm on mutation tables.
section("storm odds", function()
	if not (storm and Drive) then
		return
	end
	local base = {
		{ id = "none", weight = 9300 },
		{ id = "frosted", weight = 250 },
		{ id = "rusted_gold", weight = 180 },
		{ id = "ionized", weight = 120 },
		{ id = "solar_flared", weight = 90 },
		{ id = "void_touched", weight = 60 },
	}
	local eclipse = table.clone(base)
	eclipse[1] = { id = "none", weight = 9060 }
	eclipse[6] = { id = "void_touched", weight = 300 }
	for name, t in { base = base, eclipse = eclipse } do
		local out = Drive.stormRollTable(t)
		check(storm.tableSum(out) == 10000, name .. " with the storm sums to 10,000")
		check(out[2].weight == t[2].weight * 2, name .. ": Frosted doubles during the storm")
	end
end)

-- 5. The reward through the ledger.
section("reward", function()
	if not (meterModule and schema and contract) then
		return
	end
	local amount =
		meterModule.driveReward(12 * 10000, driveContent.DRIVE.rewardDockSeconds, driveContent.DRIVE.rewardMinScrap)
	check(amount == 720, "a 12/s dock earns 60 s of income (720)")
	check(
		meterModule.driveReward(0, 60, driveContent.DRIVE.rewardMinScrap) == driveContent.DRIVE.rewardMinScrap,
		"an empty dock earns the minimum"
	)
	if not ledger then
		return
	end
	local data = schema.newProfile()
	check(ledger.mintScrap(data, contract.SOURCE_DRIVE, amount) == true, "the drive source mints")
	check(data.ledger.minted.drive == amount, "the mint is booked under drive")
	check(ledger.audit(data, schema.botCount(data)).ok == true, "the ledger audit holds")
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
