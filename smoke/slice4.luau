-- Slice 4 smoke test for the TEST place: "Collection". Run with scripts/smoke-test.sh after
-- publish-test.sh. A Luau Execution task has no players, so every check requires the modules
-- directly and calls them without a Player:
--   1. The place boots (the server script, or boot() called here) and the BotReveal remote exists.
--   2. The Collection service runs: every wreck in the WreckFeed has a server-side roll, and no
--      feed entry carries a roll attribute (clients learn the roll only from the reveal). A roll
--      taken for a docked wreck is gone afterwards, and its reveal payload passes the client guard.
--   3. After AssetLoader is Ready, BotBuilder builds every model in content from its uploaded mesh
--      (no fallback), and again from the primitive fallback alone. Each build, plus the objects
--      its rarity look adds (the Epic shell), stays within 12 objects, has a PrimaryPart and eyes
--      in the glow slot, and the eyes carry the tier glow colour.
--   4. Size scales the bot, every model at the largest size fits its pad (it does not reach the
--      next pad), Chrome turns the Primary slot to Metal, and Prototype paints its own white glow.
--   5. Every model, size and variant earns more than 0 Scrap per second.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local BOOT_WAIT_SECONDS = 5
local ART_WAIT_SECONDS = 60
local FEED_WAIT_SECONDS = 15
local MAX_BOT_OBJECTS = 12
-- Attribute names a feed entry must never carry: they would leak the roll before the reveal.
local ROLL_ATTRIBUTES = { "Rarity", "BotModel", "Model", "Variant", "SizeId", "Roll" }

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

-- 1. Boot and the reveal remote.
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
	local reveal = remotes and remotes:FindFirstChild("BotReveal")
	check(reveal ~= nil and reveal:IsA("RemoteEvent"), "remote BotReveal is a RemoteEvent")
end)

local collection = load(shared, { "content", "generatedCollection" })
local catalog = load(shared, { "collection", "catalog" })
local looks = load(shared, { "collection", "looks" })
-- Pale tier glow is capped (shared/art/style glowSafeHex) so a Common bot's eyes keep their tint.
local artStyle = load(shared, { "art", "style" })
local padFit = load(shared, { "collection", "padFit" })
local reveal = load(shared, { "collection", "reveal" })
local botFields = load(shared, { "collection", "bot" })
local generated = load(shared, { "content", "generated" })
local fleet = load(shared, { "fleet", "fleet" })
local income = load(shared, { "economy", "income" })
local Collection = load(serverTs, { "services", "Collection" })
local builder = load(serverTs, { "services", "BotBuilder" })

-- 2. Spawn rolls.
section("spawn rolls", function()
	if not (Collection and reveal and botFields) then
		return
	end
	local feed = ReplicatedStorage:FindFirstChild("WreckFeed")
	check(feed ~= nil, "ReplicatedStorage.WreckFeed exists")
	if not feed then
		return
	end
	local hasWreck = waitFor(FEED_WAIT_SECONDS, function()
		return #feed:GetChildren() > 0
	end)
	check(hasWreck, "the spawner has published a wreck")
	local rolled, leaks = 0, 0
	for _, entry in feed:GetChildren() do
		local roll = Collection.peekRoll(entry.Name)
		if roll ~= nil then
			rolled += 1
		else
			-- A wreck that docked or expired between the listing and this check has no roll.
			check(entry.Parent == nil, "wreck " .. entry.Name .. " has a server-side roll")
		end
		for _, name in ROLL_ATTRIBUTES do
			if entry:GetAttribute(name) ~= nil then
				leaks += 1
			end
		end
	end
	print(string.format("info: %d feed wrecks with a roll", rolled))
	check(rolled > 0, "live wrecks have server-side rolls")
	check(leaks == 0, "no feed entry carries a roll attribute")

	-- A dock takes the roll once.
	local id = "smoke_wreck_" .. tostring(math.random(1, 1e9))
	local roll = Collection.rollAtSpawn(id, "dock_ring", workspace:GetServerTimeNow())
	check(catalog.isModelId(roll.model) and catalog.isRarityId(roll.rarity), "a roll names a model and a tier")
	check(catalog.modelOf(roll.model).rarity == roll.rarity, "the roll's tier is its model's tier")
	local taken = Collection.takeRoll(id)
	check(taken == roll, "takeRoll returns the spawn roll")
	check(Collection.takeRoll(id) == nil, "a roll is taken only once")

	local bot = fleet.rolledBot(botFields.toBotFields(roll))
	local rate = income.botRateBp(bot, generated.ECONOMY)
	local payload = reveal.buildRevealPayload({ id = "b1", roll = roll, rateBp = rate })
	local parsed = reveal.parseRevealPayload(payload)
	check(
		parsed ~= nil and parsed.model == roll.model and parsed.rateBp == rate,
		"the reveal payload passes the client guard"
	)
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

-- 3 and 4. BotBuilder for every model, from the meshes and from the fallback.
section("bot builder", function()
	if not (builder and collection and looks and catalog) then
		return
	end
	local artReady = waitFor(ART_WAIT_SECONDS, function()
		local art = ReplicatedStorage:FindFirstChild("HaulbeamArt")
		return art ~= nil and art:GetAttribute("Ready") == true
	end)
	check(artReady, "ReplicatedStorage.HaulbeamArt is Ready")
	local art = ReplicatedStorage:FindFirstChild("HaulbeamArt")
	if art then
		print(
			string.format(
				"info: art loaded %s, fallback %s",
				tostring(art:GetAttribute("LoadedCount")),
				tostring(art:GetAttribute("FallbackCount"))
			)
		)
		check(art:GetAttribute("FallbackCount") == 0, "AssetLoader reports 0 on fallback")
	end

	local models = collection.BOT_MODELS
	-- Slice 5 grows the roster to 25; slice5.luau checks the exact count.
	check(#models >= 10, "content has at least the 10 slice-4 bot models (" .. #models .. ")")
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
			-- Worst case for the budget: the same model rolled as an Epic, with its shell.
			local worst = parts + looks.lookExtraObjects("E", primaries)
			local tag = string.format("%s (%s, %s)", row.id, mode, built.source)
			print(string.format("info: %s parts %d, primary %d, with Epic shell %d", tag, parts, primaries, worst))
			if mode == "mesh" then
				check(built.source == "asset-loader", row.id .. " builds from its uploaded mesh")
			else
				check(built.source == "primitive", row.id .. " builds from the primitive fallback")
			end
			check(worst <= MAX_BOT_OBJECTS, tag .. " is within 12 objects with its rarity look")
			check(model.PrimaryPart ~= nil, tag .. " has a PrimaryPart")
			check(primaries >= 1, tag .. " has a Primary-slot part for the Epic shell")
			local glow = slotParts(model, "glow")
			check(#glow >= 1, tag .. " has eyes in the glow slot")
			local want = Color3.fromHex(artStyle.glowSafeHex(looks.rarityLookPlan(row.rarity, false).glowHex)):ToHex()
			local tinted = #glow > 0
			for _, g in glow do
				if g.Color:ToHex() ~= want then
					tinted = false
				end
			end
			check(tinted, tag .. " eyes carry the " .. row.rarity .. " glow colour")
			model:Destroy()
		end
	end

	-- Size, Chrome and Prototype on one model.
	local small = builder.buildBot("walker_stomper", "C", 6000)
	local big = builder.buildBot("walker_stomper", "C", 22000)
	local _, smallSize = small.model:GetBoundingBox()
	local _, bigSize = big.model:GetBoundingBox()
	-- The Stomper is squeezed to fit its pad (shared/collection/padFit), so Colossal is less than
	-- 22000 / 6000 times a Tiny one, but still well over twice as tall.
	check(bigSize.Y > smallSize.Y * 2, "a Colossal bot is scaled up from a Tiny one")
	small.model:Destroy()
	big.model:Destroy()
	if padFit and collection then
		local largest = 10000
		for _, s in collection.SIZES do
			largest = math.max(largest, s.multiplierBp)
		end
		for _, row in collection.BOT_MODELS do
			local b = builder.buildBot(row.id, row.rarity, largest)
			local _, extent = b.model:GetBoundingBox()
			local widest = math.max(extent.X, extent.Z)
			check(
				widest <= padFit.MAX_BOT_FOOTPRINT_STUDS + 0.01,
				string.format("%s at the largest size fits its pad (%.2f studs)", row.id, widest)
			)
			b.model:Destroy()
		end
	end
	local chrome = builder.buildBot("scuttler_platebug", "U", 10000, "chrome")
	local metal = true
	for _, p in slotParts(chrome.model, "primary") do
		if p.Material ~= Enum.Material.Metal then
			metal = false
		end
	end
	check(metal, "Chrome turns the Primary slot to Metal")
	chrome.model:Destroy()
	local proto = builder.buildBot("scuttler_platebug", "U", 10000, "prototype")
	local white = true
	for _, g in slotParts(proto.model, "glow") do
		if g.Color:ToHex() ~= "ffffff" then
			white = false
		end
	end
	check(white, "Prototype paints its own white glow")
	proto.model:Destroy()
end)

-- 5. Income for every roll.
section("income", function()
	if not (collection and fleet and income and generated and botFields) then
		return
	end
	local lowest = math.huge
	for _, row in collection.BOT_MODELS do
		for _, size in collection.SIZES do
			for _, variant in collection.VARIANTS do
				local roll = { model = row.id, rarity = row.rarity, size = size.id, variant = variant.id }
				local rate = income.botRateBp(fleet.rolledBot(botFields.toBotFields(roll)), generated.ECONOMY)
				lowest = math.min(lowest, rate)
			end
		end
	end
	print(string.format("info: lowest bot rate %d bp of Scrap per second", lowest))
	check(lowest > 0, "every model, size and variant earns more than 0 Scrap per second")
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
