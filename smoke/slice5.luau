-- Slice 5 smoke test for the TEST place: "Zones and Relay Pads". Run with scripts/smoke-test.sh
-- after publish-test.sh. A Luau Execution task has no players, so every check requires the
-- modules directly and calls them without a Player:
--   1. The place boots (the server script, or boot() called here) and the UnlockZone,
--      BuyRelayPad and ZoneResult remotes exist.
--   2. The zone world is built: a deck for the Ice Belt and the Rust Moon that joins the Dock
--      Ring deck end to end, a frame at each gate, and after the art loads a Relay Pad stand
--      (pad_relay, from its uploaded mesh) in every zone and the zone set pieces.
--   3. One spawner per zone: every zone has wrecks drifting in it, every feed wreck belongs to a
--      zone, drifts inside that zone, is a type from that zone's mix, and has a server-side roll
--      whose model that zone's bot table can roll.
--   4. The zone rules run in the engine: a gate unlock burns the zone_fee, a Relay Pad purchase
--      burns the relay sink, a smooth tow onto an owned pad is accepted and the same tow onto a
--      pad the player does not own is refused (relay_not_owned); the server's claim router sends
--      a wreck on a pad to the relay check; the access check sends a player without the zone
--      back to the zone before it.
--   5. The zone looks differ per zone (key, rim, fog) and every zone's six sky faces have
--      uploaded ids; the Dock Ring look is still slice 1b's. Standing at each zone's arrival
--      point sets that zone's Zone attribute, and the client maps it to that zone's look.
--   6. After AssetLoader is Ready (0 fallbacks), BotBuilder builds all 25 models from their
--      uploaded meshes and from the primitive fallback alone, each within 12 objects with the
--      largest rarity look of any tier, with a PrimaryPart and eyes in the glow slot.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local Workspace = game:GetService("Workspace")

local BOOT_WAIT_SECONDS = 5
local ART_WAIT_SECONDS = 90
-- Spawners run on their own intervals (6 to 7 s); give every zone time for a first wreck.
local SPAWN_WAIT_SECONDS = 25
local MAX_BOT_OBJECTS = 12
local TIERS = { "C", "U", "R", "E", "L" }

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

-- 1. Boot and the zone remotes.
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
	for _, name in { "UnlockZone", "BuyRelayPad", "ZoneResult", "DockClaim" } do
		local r = remotes and remotes:FindFirstChild(name)
		check(r ~= nil and r:IsA("RemoteEvent"), "remote " .. name .. " is a RemoteEvent")
	end
end)

local zonesContent = load(shared, { "content", "generatedZones" })
local generated = load(shared, { "content", "generated" })
local collection = load(shared, { "content", "generatedCollection" })
local catalog = load(shared, { "collection", "catalog" })
local tables = load(shared, { "collection", "tables" })
local looks = load(shared, { "collection", "looks" })
local layout = load(shared, { "zones", "layout" })
local relay = load(shared, { "zones", "relay" })
local seams = load(shared, { "zones", "seams" })
local service = load(shared, { "zones", "service" })
local zoneLook = load(shared, { "look", "zoneLook" })
local zonesContract = load(shared, { "zones", "contract" })
local art = load(shared, { "generated", "art" })
local rules = load(shared, { "towserver", "rules" })
local validation = load(shared, { "towserver", "validation" })
local Spawn = load(serverTs, { "services", "Spawn" })
local Collection = load(serverTs, { "services", "Collection" })
local World = load(serverTs, { "services", "World" })
local builder = load(serverTs, { "services", "BotBuilder" })

local function inside(p: Vector3, box): boolean
	return math.abs(p.X - box.centre.x) <= box.halfSize.x
		and math.abs(p.Y - box.centre.y) <= box.halfSize.y
		and math.abs(p.Z - box.centre.z) <= box.halfSize.z
end

-- 2. The zone world.
section("zone world", function()
	if not (zonesContent and layout) then
		return
	end
	local world = Workspace:FindFirstChild("ZoneWorld")
	check(world ~= nil, "Workspace.ZoneWorld exists")
	if not world then
		return
	end
	local ids = zonesContent.ZONE_IDS
	for i, zone in ids do
		if i > 1 then
			local deck = world:FindFirstChild("Deck_" .. zone)
			check(deck ~= nil and deck:IsA("BasePart") and deck.Anchored, "the " .. zone .. " deck is an anchored part")
			local frame = world:FindFirstChild("GateFrame_" .. zone)
			check(frame ~= nil and #frame:GetChildren() >= 3, "the " .. zone .. " gate has a frame")
			local a = layout.deckBox(ids[i - 1])
			local b = layout.deckBox(zone)
			check(
				math.abs((a.centre.z + a.halfSize.z) - (b.centre.z - b.halfSize.z)) < 1e-6,
				zone .. " deck joins the one before it"
			)
		end
	end
	local dockDeck = Workspace:FindFirstChild("HaulbeamWorld") and Workspace.HaulbeamWorld:FindFirstChild("Deck")
	check(dockDeck ~= nil, "the Dock Ring deck is still built")

	local artFolder = ReplicatedStorage:FindFirstChild("HaulbeamArt")
	local ready = waitFor(ART_WAIT_SECONDS, function()
		local f = ReplicatedStorage:FindFirstChild("HaulbeamArt")
		return f ~= nil and f:GetAttribute("Ready") == true and Workspace:FindFirstChild("ZoneArt") ~= nil
	end)
	check(ready, "the art is Ready and the zones are dressed")
	local dressed = Workspace:FindFirstChild("ZoneArt")
	if not dressed then
		return
	end
	-- Placement runs right after the folder appears; give it a moment to finish.
	waitFor(10, function()
		return dressed:FindFirstChild("RustPlanet") ~= nil
	end)
	for _, zone in ids do
		local pad = dressed:FindFirstChild("RelayPad_" .. zone)
		check(pad ~= nil and pad:IsA("Model"), "the " .. zone .. " Relay Pad stand is placed")
		if pad then
			check(pad:GetAttribute("Fallback") == false, "the " .. zone .. " Relay Pad uses its uploaded mesh")
			local bay = layout.relayPadBay(zone)
			check(
				inside(pad:GetPivot().Position + Vector3.new(0, 0.5, 0), bay),
				"the " .. zone .. " Relay Pad stands in its bay"
			)
		end
	end
	for _, name in { "IceShard", "IceFloeA", "IcePlanet", "RustCrawler", "RustMesaA", "CraterA", "RustPlanet" } do
		local m = dressed:FindFirstChild(name)
		check(m ~= nil, "set piece " .. name .. " is placed")
		if m then
			check(m:GetAttribute("Fallback") == false, "set piece " .. name .. " uses its uploaded mesh")
		end
	end
	if artFolder then
		print(
			string.format(
				"info: art loaded %s, fallback %s",
				tostring(artFolder:GetAttribute("LoadedCount")),
				tostring(artFolder:GetAttribute("FallbackCount"))
			)
		)
	end
end)

-- 3. One spawner per zone.
section("zone spawners", function()
	if not (Spawn and Collection and zonesContent and layout and tables and catalog and collection) then
		return
	end
	local ids = zonesContent.ZONE_IDS
	local all = waitFor(SPAWN_WAIT_SECONDS, function()
		for _, zone in ids do
			if Spawn.countIn(zone) == 0 then
				return false
			end
		end
		return true
	end)
	for _, zone in ids do
		print(string.format("info: %s has %d wrecks drifting", zone, Spawn.countIn(zone)))
	end
	check(all, "every zone has a wreck drifting in it")
	local feed = ReplicatedStorage:FindFirstChild("WreckFeed")
	if not feed then
		fail("ReplicatedStorage.WreckFeed is missing")
		return
	end
	local source = Spawn.wrecks()
	local seen, inZone, typed, rolled, total = {}, 0, 0, 0, 0
	for _, node in feed:GetChildren() do
		local id = node.Name
		local zone = Spawn.zoneOfWreck(id)
		local entry = source:get(id)
		if zone == nil or entry == nil then
			-- Docked or expired between the listing and this check.
			continue
		end
		total += 1
		check(seen[id] == nil, "wreck id " .. id .. " is unique")
		seen[id] = true
		local p = source:positionOf(entry)
		if layout.zoneAt(p) == zone then
			inZone += 1
		else
			fail(
				string.format("wreck %s of %s drifts at (%.0f, %.0f, %.0f), outside its zone", id, zone, p.x, p.y, p.z)
			)
		end
		local mixOk = false
		for _, w in zonesContent.ZONES[zone].wrecks do
			if w.type == entry.typeId and w.weight > 0 then
				mixOk = true
			end
		end
		if mixOk then
			typed += 1
		else
			fail(string.format("wreck %s of %s is type %s, not in the zone's mix", id, zone, tostring(entry.typeId)))
		end
		local roll = Collection.peekRoll(id)
		if roll then
			local t = tables.baseTables(zone)
			local allowed = false
			for _, e in t.models[roll.rarity] or {} do
				if e.id == roll.model and e.weight > 0 then
					allowed = true
				end
			end
			if allowed then
				rolled += 1
			else
				fail(string.format("wreck %s of %s rolled %s, which that zone cannot roll", id, zone, roll.model))
			end
		else
			fail("wreck " .. id .. " has no server-side roll")
		end
	end
	print(string.format("info: %d live wrecks, %d in zone, %d typed, %d rolled", total, inZone, typed, rolled))
	check(total > 0 and inZone == total and typed == total and rolled == total, "every live wreck fits its zone")
end)

-- 4. The zone rules.
section("zone rules", function()
	if not (seams and service and relay and layout and validation and rules and generated and zonesContent) then
		return
	end
	local TOW = generated.TOW
	local profiles = seams.InMemoryZoneProfiles.new()
	local ledger = seams.InMemoryScrapLedger.new(profiles)
	local analytics = seams.RecordingZoneAnalytics.new()
	local logic = service.ZoneLogic.new({ profiles = profiles, ledger = ledger, analytics = analytics })
	local ice = zonesContent.ZONES.ice_belt
	local user = 42
	profiles:put(
		user,
		{ beamPower = ice.gate.beamPower, scrap = ice.gate.fee + ice.relayPadPrice, zones = {}, relays = {} }
	)
	local u = logic:unlock(user, "ice_belt")
	check(u.ok == true, "a player with the Beam Power and the fee opens the Ice Belt")
	check(ledger.burned.zone_fee == ice.gate.fee, "the gate fee goes through the zone_fee sink")
	local b = logic:buyRelay(user, "ice_belt")
	check(b.ok == true, "the player buys the Ice Belt Relay Pad")
	check(ledger.burned.relay == ice.relayPadPrice, "the pad price goes through the relay sink")
	check(profiles:read(user).scrap == 0, "both purchases took exactly their price")
	local poor = logic:unlock(user, "rust_moon")
	check(poor.ok == false, "the Rust Moon stays shut without its Beam Power and fee")

	-- A smooth tow onto the pad, 60 studs in at tow speed, sampled at 10 Hz.
	local function towOnto(zone: string)
		local pad = layout.relayPadBay(zone).centre
		local from = { x = pad.x, y = pad.y, z = pad.z + 60 }
		local track = validation.TowTrack.new(0, from, TOW, rules.SERVER_TOW_RULES)
		local duration = 60 / TOW.towSpeedStudsPerSecond
		local steps = math.ceil(duration * 10)
		for i = 1, steps do
			local k = i / steps
			track:add({ x = pad.x, y = pad.y, z = from.z - 60 * k }, duration * k)
		end
		return {
			track = track,
			wreckPosition = pad,
			characterPosition = { x = pad.x, y = pad.y - 3, z = pad.z + 8 },
			now = duration,
			zone = zone,
		}
	end
	local accepted = logic:checkRelayClaim(user, towOnto("ice_belt"), TOW)
	check(
		accepted.ok == true,
		"a smooth tow onto an owned Relay Pad docks" .. (if accepted.ok then "" else ": " .. tostring(accepted.reason))
	)
	local refused = logic:checkRelayClaim(user, towOnto("rust_moon"), TOW)
	check(
		refused.ok == false and refused.reason == "relay_not_owned",
		"a tow onto a pad the player does not own is refused"
	)
	check(relay.isSoftRelayReject("relay_not_owned") == false, "relay_not_owned ends the tow")

	local dockBay = if World then World.DOCK_BAY else rules.dockBay(TOW.dockBayRadiusStuds)
	local padCentre = layout.relayPadBay("ice_belt").centre
	local target = relay.pickClaimTarget(padCentre, dockBay, { relays = { "ice_belt" } })
	check(target.kind == "relay" and target.zone == "ice_belt", "a claim from a Relay Pad goes to the relay check")
	local home = relay.pickClaimTarget(dockBay.centre, dockBay, { relays = { "ice_belt" } })
	check(home.kind == "dock", "a claim from the dock bay goes to the dock check")

	local function has(list)
		return function(zone: string)
			if zone == "dock_ring" then
				return true
			end
			for _, z in list do
				if z == zone then
					return true
				end
			end
			return false
		end
	end
	local back = layout.canEnter(has({}), layout.arrivalPoint("ice_belt"))
	check(
		back.ok == false and layout.zoneAt(back.sendTo) == "dock_ring",
		"a player without the Ice Belt is sent back to the Dock Ring"
	)
	local backRust = layout.canEnter(has({ "ice_belt" }), layout.arrivalPoint("rust_moon"))
	check(
		backRust.ok == false and layout.zoneAt(backRust.sendTo) == "ice_belt",
		"a player without the Rust Moon is sent back to the Ice Belt"
	)
	check(
		layout.canEnter(has({ "ice_belt" }), layout.arrivalPoint("ice_belt")).ok == true,
		"a player with the Ice Belt may stand in it"
	)
end)

-- 5. Zone looks.
section("zone looks", function()
	if not (zoneLook and art and zonesContent) then
		return
	end
	local seenKeys, seenFog = {}, {}
	for _, zone in zonesContent.ZONE_IDS do
		local id = zonesContent.ZONES[zone].look
		local v = zoneLook.zoneLook(id, false)
		check(seenKeys[v.lighting.colorShiftTopHex] == nil, id .. " has its own key light")
		check(seenFog[v.atmosphere.colorHex] == nil, id .. " has its own fog")
		seenKeys[v.lighting.colorShiftTopHex] = true
		seenFog[v.atmosphere.colorHex] = true
		local keys = zoneLook.skyFaceKeys(id)
		local uploaded = 0
		for _, face in zoneLook.SKY_FACES do
			local image = art.ART_IMAGES[keys[face]]
			if image and image.assetId and image.assetId > 0 then
				uploaded += 1
			end
		end
		check(uploaded == 6, id .. " has six uploaded sky faces (" .. uploaded .. ")")
	end
	local dock = zoneLook.zoneLook("dockRing", false)
	check(
		dock.lighting.colorShiftTopHex == "#C9B8FF" and dock.atmosphere.colorHex == "#1C1045",
		"the Dock Ring look is unchanged"
	)
	local ice = zoneLook.zoneLook("iceBelt", false)
	check(ice.lighting.colorShiftBottomHex == "#8FD8FF", "the Ice Belt rim is the palette's")
	local rust = zoneLook.zoneLook("rustMoon", true)
	check(
		rust.bloom.enabled == false and rust.atmosphere.colorHex == "#3A1A14",
		"the Rust Moon Lite look keeps its fog and drops Bloom"
	)
	-- The swap: the Zone attribute the server's access check sets for a character at each zone's
	-- arrival point, and the look the client maps that value to.
	if zonesContract and layout then
		for _, zone in zonesContent.ZONE_IDS do
			local value = zonesContract.zoneAttributeAt(layout.arrivalPoint(zone))
			check(value == zone, zone .. " arrival sets the Zone attribute to " .. tostring(value))
			check(
				zonesContract.lookForZoneAttribute(value) == zonesContent.ZONES[zone].look,
				zone .. " attribute shows the " .. zonesContent.ZONES[zone].look .. " look"
			)
		end
		check(zonesContract.lookForZoneAttribute("") == nil, "between zones the look stays as it is")
	end
end)

local function slotParts(model: Model, slot: string): { BasePart }
	local out = {}
	for _, d in model:GetDescendants() do
		if d:IsA("BasePart") and d:GetAttribute("Slot") == slot then
			table.insert(out, d)
		end
	end
	return out
end

-- 6. BotBuilder for all 25 models, from the meshes and from the fallback.
section("bot builder", function()
	if not (builder and collection and looks) then
		return
	end
	local ready = waitFor(ART_WAIT_SECONDS, function()
		local f = ReplicatedStorage:FindFirstChild("HaulbeamArt")
		return f ~= nil and f:GetAttribute("Ready") == true
	end)
	check(ready, "ReplicatedStorage.HaulbeamArt is Ready")
	local f = ReplicatedStorage:FindFirstChild("HaulbeamArt")
	if f then
		check(f:GetAttribute("FallbackCount") == 0, "AssetLoader reports 0 on fallback")
	end
	local models = collection.BOT_MODELS
	check(#models == 25, "content has 25 bot models (" .. #models .. ")")
	local families = {}
	for _, row in models do
		families[row.family] = (families[row.family] or 0) + 1
	end
	for _, family in { "scuttlers", "walkers", "orbiters", "haulers", "driftlings" } do
		check(families[family] == 5, family .. " has 5 models")
	end
	for _, row in models do
		for _, mode in { "mesh", "fallback" } do
			local sources = if mode == "fallback" then {} else nil
			local ok, built = pcall(builder.buildBot, row.id, row.rarity, 10000, "standard", sources)
			if not ok then
				fail(string.format("%s (%s) builds: %s", row.id, mode, tostring(built)))
				continue
			end
			local model = built.model
			local parts = builder.partCount(model)
			local primaries = #slotParts(model, "primary")
			local worst = parts
			for _, tier in TIERS do
				worst = math.max(worst, parts + looks.lookExtraObjects(tier, primaries))
			end
			local tag = string.format("%s (%s, %s)", row.id, mode, built.source)
			print(string.format("info: %s parts %d, worst with a rarity look %d", tag, parts, worst))
			if mode == "mesh" then
				check(built.source == "asset-loader", row.id .. " builds from its uploaded mesh")
			else
				check(built.source == "primitive", row.id .. " builds from the primitive fallback")
			end
			check(worst <= MAX_BOT_OBJECTS, tag .. " is within 12 objects with any rarity look")
			check(model.PrimaryPart ~= nil, tag .. " has a PrimaryPart")
			check(#slotParts(model, "glow") >= 1, tag .. " has eyes in the glow slot")
			model:Destroy()
		end
	end
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
