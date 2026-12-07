-- Slice 3 smoke test for the TEST place: "Weight and training". Run with scripts/smoke-test.sh
-- after publish-test.sh. A Luau Execution task has no players, so every check requires the modules
-- directly and calls them without a Player:
--   1. The place boots and the slice-3 remotes exist: Capacitor, BuyUpgrade, CapacitorResult,
--      UpgradeResult (next to the slice-1 and slice-2 ones).
--   2. After the art loads, the Capacitor Rig is the uploaded capacitor_rig mesh, stands at its
--      place within 12 parts with its glowing Ring, and pickup_power_cell is a loaded mesh.
--   3. The spawner publishes typed wrecks: every WreckFeed entry names a known wreck type.
--   4. Weight: mass bands, Beam Power gains, and tow speeds (a fresh player pulls a light wreck
--      faster than walking and a heavy one at under half; training closes the gap).
--   5. Tension: a sustained overload drops after 1.5 s over; walking wobble and sprints do not;
--      the rope reels in from the lock distance.
--   6. Capacitor: a perfect hold pays, a bad one misses, and gains stop at the per-minute cap.
--   7. Upgrades: a purchase burns Scrap into the "upgrade" sink, the ledger audit holds, and
--      Dock Pads moves a stored bot onto the new pad.
--   8. Eight full docks at 12 pads each, plus impostors, stay within the server part budget, and
--      a cleared plot goes back to 6 pads.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local BOOT_WAIT_SECONDS = 5
local FEED_WAIT_SECONDS = 10
local ART_WAIT_SECONDS = 60
local WALK_SPEED = 16
local REMOTE_NAMES = {
	"TowLock",
	"TowDrop",
	"DockClaim",
	"TowEvent",
	"ClaimOffline",
	"SetLite",
	"PerfReport",
	"Capacitor",
	"BuyUpgrade",
	"CapacitorResult",
	"UpgradeResult",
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
assert(shared and packages and serverTs, "compiled game folders are missing")

-- 1. Boot and remotes.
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
	local remotes = ReplicatedStorage:FindFirstChild("Remotes")
	check(remotes ~= nil, "ReplicatedStorage.Remotes exists")
	if remotes then
		for _, name in REMOTE_NAMES do
			local remote = remotes:FindFirstChild(name)
			check(remote ~= nil and remote:IsA("RemoteEvent"), "remote " .. name .. " is a RemoteEvent")
		end
	end
end)

local generated = load(shared, { "content", "generated" })
local collection = load(shared, { "content", "generatedCollection" })
local schema = load(shared, { "profile", "schema" })
local ids = load(shared, { "ids" })
local fleet = load(shared, { "fleet", "fleet" })
local weight = load(shared, { "training", "weight" })
local upgrades = load(shared, { "training", "upgrades" })
local capacitor = load(shared, { "training", "capacitor" })
local tensionMod = load(shared, { "tow", "tension" })
local monitorMod = load(shared, { "towserver", "tension" })
local rules = load(shared, { "towserver", "rules" })
local ledger = load(packages, { "ledger", "src" })

-- 2. The Capacitor Rig.
section("capacitor rig", function()
	local artReady = waitFor(ART_WAIT_SECONDS, function()
		local art = ReplicatedStorage:FindFirstChild("HaulbeamArt")
		return art ~= nil and art:GetAttribute("Ready") == true
	end)
	check(artReady, "ReplicatedStorage.HaulbeamArt is Ready")
	-- Boot rebuilds the rig from the mesh right after the art is Ready.
	waitFor(5, function()
		local r = workspace:FindFirstChild("CapacitorRig")
		return r ~= nil and r:GetAttribute("TemplateSource") == "asset-loader"
	end)
	local art = ReplicatedStorage:FindFirstChild("HaulbeamArt")
	local cell = art and art:FindFirstChild("pickup_power_cell")
	check(cell ~= nil and cell:GetAttribute("Fallback") == false, "pickup_power_cell is a loaded mesh")
	local rig = workspace:FindFirstChild("CapacitorRig")
	check(rig ~= nil and rig:IsA("Model"), "Workspace.CapacitorRig is a Model")
	if not (rig and rig:IsA("Model") and rules and generated) then
		return
	end
	print("info: capacitor_rig template source: " .. tostring(rig:GetAttribute("TemplateSource")))
	check(rig:GetAttribute("TemplateSource") == "asset-loader", "the rig is the uploaded capacitor_rig mesh")
	local parts = 0
	for _, d in rig:GetDescendants() do
		if d:IsA("BasePart") then
			parts += 1
		end
	end
	check(parts >= 3 and parts <= generated.DOCK.maxPartsPerBot, "the rig has 3 to 12 parts (" .. parts .. ")")
	local ring = rig:FindFirstChild("Ring", true)
	check(ring ~= nil and ring:IsA("BasePart"), "the rig has its glowing Ring")
	local p = rules.CAPACITOR_RIG_POSITION
	local at = rig:GetPivot().Position
	check((at - Vector3.new(p.x, p.y, p.z)).Magnitude < 0.01, "the rig stands at CAPACITOR_RIG_POSITION")
end)

-- 3. Typed wrecks in the feed.
section("wreck feed", function()
	if not generated then
		return
	end
	local feed = ReplicatedStorage:FindFirstChild("WreckFeed")
	check(feed ~= nil, "ReplicatedStorage.WreckFeed exists")
	if not feed then
		return
	end
	local any = waitFor(FEED_WAIT_SECONDS, function()
		return #feed:GetChildren() > 0
	end)
	check(any, "the spawner has published at least one wreck")
	local typed = true
	for _, entry in feed:GetChildren() do
		local id = entry:GetAttribute("WreckType")
		if type(id) ~= "string" or generated.WRECK_TYPES[id] == nil then
			typed = false
			print("info: " .. entry.Name .. " has wreck type " .. tostring(id))
		end
	end
	check(typed, "every published wreck names a known wreck type")
end)

-- 4. Weight.
section("weight", function()
	if not (generated and weight and upgrades and schema) then
		return
	end
	local T = generated.TRAINING
	local TOW = generated.TOW
	local light = generated.WRECK_TYPES.hull_fragment.mass
	local heavy = generated.WRECK_TYPES.debris_tank_cracked.mass
	check(weight.massBandOf(light, T).id == "light", "the hull fragment is a light wreck")
	check(weight.massBandOf(heavy, T).id == "heavy", "the cracked tank is a heavy wreck")
	check(weight.beamPowerGain(heavy, T) > weight.beamPowerGain(light, T), "a heavy tow gives more Beam Power")
	local fresh = schema.newProfile()
	local lightTow = upgrades.towParamsFor(fresh, light, TOW, T)
	local heavyTow = upgrades.towParamsFor(fresh, heavy, TOW, T)
	print(string.format("info: fresh tow speeds: light %.2f, heavy %.2f studs/s", lightTow.speed, heavyTow.speed))
	check(lightTow.speed > WALK_SPEED, "a fresh player pulls a light wreck faster than walking")
	check(heavyTow.speed < WALK_SPEED / 2, "a fresh player pulls a heavy wreck at under half walking speed")
	fresh.beamPower = 200
	check(
		upgrades.towParamsFor(fresh, heavy, TOW, T).speed >= WALK_SPEED,
		"trained Beam Power hauls a heavy wreck at walking speed"
	)
	local rulesFor = upgrades.towRulesFor(heavyTow, TOW)
	check(rulesFor.towSpeedStudsPerSecond == heavyTow.speed, "the dock checks use the tow's own speed")
end)

-- 5. Tension.
section("tension", function()
	if not (generated and tensionMod and monitorMod) then
		return
	end
	local TOW = generated.TOW
	local function run(scenario: (number) -> number, seconds: number): number?
		local monitor = monitorMod.TensionMonitor.new(TOW)
		local t = 0
		while t < seconds do
			t += 0.1
			local seen = math.max(0, t - 0.2)
			local distance = TOW.ropeLengthStuds + scenario(seen) * TOW.tensionToleranceStuds
			local raw = tensionMod.tensionOf(distance, TOW.ropeLengthStuds, TOW.tensionToleranceStuds)
			if monitor:add(raw, t) then
				return t
			end
		end
		return nil
	end
	local at = run(function(t)
		return if t < 5 then 0.4 else 1.3
	end, 20)
	check(
		at ~= nil and at - 5 >= 1.5 and at - 5 <= 2.6,
		"a sustained overload drops after 1.5 s over (" .. tostring(at) .. ")"
	)
	check(run(function(t)
		return 0.8 + 0.12 * math.sin(t * 2 * math.pi)
	end, 60) == nil, "a strained tow with walking wobble holds")
	check(run(function(t)
		return if t % 3 < 1 then 1.4 else 0.3
	end, 60) == nil, "one-second sprints past overload do not drop the wreck")
	local reel = tensionMod.ReelRope.new(TOW.ropeLengthStuds)
	check(
		reel:update(30) == 30 and reel:update(20) == 20 and reel:update(25) == 20,
		"the rope reels in from the lock distance and never pays out"
	)
end)

-- 6. Capacitor.
section("capacitor", function()
	if not (generated and capacitor) then
		return
	end
	local C = generated.CAPACITOR
	local charge = capacitor.CapacitorCharge.new(C)
	charge:press(1)
	local r = charge:release(1 + C.targetHoldSeconds)
	check(r ~= nil and r.grade == "perfect" and r.gain == C.perfectGain, "a perfect hold pays perfectGain")
	charge:press(10)
	local miss = charge:release(10.1)
	check(miss ~= nil and miss.grade == "miss" and miss.gain == 0, "a short tap misses")
	-- A fresh rig: a minute and more of perfect charges never holds more than the cap in any
	-- 60 seconds, and some charges come back "capped".
	local fresh = capacitor.CapacitorCharge.new(C)
	local t = 100
	local within = true
	local cappedSeen = false
	for _ = 1, 60 do
		fresh:press(t)
		local res = fresh:release(t + C.targetHoldSeconds)
		if res and res.grade == "capped" then
			cappedSeen = true
		end
		if fresh:gainedWithin(t + C.targetHoldSeconds) > C.perMinuteCap then
			within = false
		end
		t += C.targetHoldSeconds + C.cooldownSeconds + 0.01
	end
	check(within, "perfect charges never hold more than the cap in any 60 seconds")
	check(cappedSeen, "past the cap a charge comes back capped")
end)

-- 7. Upgrades through the ledger.
section("upgrades", function()
	if not (generated and upgrades and schema and ledger and fleet and ids) then
		return
	end
	local data = schema.newProfile()
	ledger.mintScrap(data, "debug_grant", 100000)
	local cost = generated.UPGRADES.tow_speed.levels[1].cost
	local bought = upgrades.buyUpgrade(data, "tow_speed")
	check(bought.ok == true and data.scrap == 100000 - cost, "Tow Speed costs its level-1 price")
	check(data.ledger.burned.upgrade == cost, "the cost went into the 'upgrade' sink")
	check(ledger.audit(data, schema.botCount(data)).ok, "the ledger audit holds after a purchase")
	local poor = schema.newProfile()
	local refused = upgrades.buyUpgrade(poor, "pad_slots")
	check(refused.ok == false and refused.reason == "not_enough_scrap", "a purchase without Scrap is refused")

	local uids = ids.CountingIds.new("u")
	for _ = 1, 8 do
		fleet.rebootBot(
			data,
			fleet.placeholderBot(collection.PLACEHOLDER_ROLLS),
			uids,
			{ padCount = 6, storageCap = 300 }
		)
	end
	check(#data.docked == 6, "six bots on pads, two in storage")
	check(upgrades.buyUpgrade(data, "pad_slots").ok == true, "Dock Pads level 1 is bought")
	local caps = { padCount = upgrades.padCountOf(data, generated.DOCK), storageCap = 300 }
	check(caps.padCount == 7, "the player now has 7 pads")
	check(fleet.fillPads(data, caps) == 1 and #data.docked == 7, "a stored bot moved onto the new pad")
	check(ledger.audit(data, schema.botCount(data)).ok, "the ledger audit holds after the pad upgrade")
end)

-- 8. Eight full docks at 12 pads within the server part budget.
section("docks at 12 pads", function()
	local docks = load(serverTs, { "services", "Docks" })
	if not (docks and generated and fleet and upgrades) then
		return
	end
	local dock = generated.DOCK
	local maxPads = upgrades.maxPadCount(dock)
	check(maxPads == 12, "the Dock Pads upgrade tops out at 12 pads")
	for i = 0, dock.plotCount - 1 do
		docks.setPadCount(i, maxPads)
		local bots = {}
		for pad = 0, maxPads - 1 do
			table.insert(bots, {
				uid = string.format("smoke3-%d-%d", i, pad),
				bot = fleet.placeholderBot(collection.PLACEHOLDER_ROLLS),
				pad = pad,
			})
		end
		docks.renderBots(i, bots)
	end
	local total = docks.dockPartCount()
	print(
		string.format("info: 8 full docks at %d pads use %d parts (budget %d)", maxPads, total, dock.serverPartBudget)
	)
	check(total <= dock.serverPartBudget, "8 full 12-pad docks plus impostors are within the server part budget")
	local root = docks.docksRoot()
	local botModels, rings = 0, 0
	local standing = true
	for i = 0, dock.plotCount - 1 do
		local plot = root:FindFirstChild("Plot" .. (i + 1))
		if plot then
			-- A primitive pad's ring is a child of the plot; a mesh pad's is inside its Pad<n> model.
			for _, child in plot:GetDescendants() do
				if
					child:IsA("BasePart")
					and string.match(child.Name, "^PadRing")
					and child.Material == Enum.Material.Neon
				then
					rings += 1
				end
			end
			local folder = plot:FindFirstChild("Bots")
			for _, m in (folder and folder:GetChildren() or {}) do
				botModels += 1
				local pad = plot:FindFirstChild("Pad" .. tostring((m:GetAttribute("Pad") or 0) + 1))
				local cf, size = m:GetBoundingBox()
				local bottom = cf.Position.Y - size.Y / 2
				-- The bot stands on its pad: its lowest point is at the pad top (legs splay a little).
				-- The pad is a primitive disc (an upright cylinder: height is Size.X) or the pad mesh.
				local padTop = nil
				if pad and pad:IsA("Model") then
					local padCf, padSize = pad:GetBoundingBox()
					padTop = padCf.Position.Y + padSize.Y / 2
				elseif pad and pad:IsA("BasePart") then
					padTop = pad.Position.Y + pad.Size.X / 2
				end
				if padTop == nil or bottom < padTop - 0.2 or bottom > padTop + 0.5 then
					standing = false
				end
			end
		end
	end
	check(botModels == dock.plotCount * maxPads, "every one of the 12 pads of every dock holds a bot")
	check(rings == dock.plotCount * maxPads, "every pad has a Glow ring")
	check(standing, "every bot stands on its own pad")
	for i = 0, dock.plotCount - 1 do
		docks.clearPlot(i)
	end
	local plot1 = root:FindFirstChild("Plot1")
	check(
		plot1 ~= nil and plot1:GetAttribute("PadCount") == dock.padCount and plot1:FindFirstChild("Pad7") == nil,
		"a cleared plot goes back to " .. dock.padCount .. " pads"
	)
end)

if #failures == 0 then
	print("SMOKE PASS")
end
return #failures == 0
