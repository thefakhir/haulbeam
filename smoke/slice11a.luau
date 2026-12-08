-- Slice 11a smoke test for the TEST place: "Cosmetic shop". Run with scripts/smoke-test.sh after
-- publish-test.sh. A Luau Execution task has no players, so every check requires the modules
-- directly and calls them without a Player:
--   1. The place boots (the Shop service starts with it) and the EquipCosmetic remote exists.
--   2. Shop content: two passes, each unlocking cosmetics of one slot; a pass whose id is 0 is
--      never live and passById(0) finds nothing, so the server never asks Roblox about it.
--   3. The pass rules run in the engine: id 0 grants nothing; a granted pass's cosmetics are worn
--      through the Registry's equip path in their own slot only; the save repair keeps the dock
--      slot; and grants and equips leave everything but the cosmetics of a profile untouched
--      (Scrap, the ledger, Beam Power, upgrades, bots, the Registry book).
--   4. Dock themes on eight full docks: a theme recolours the deck, the home's deck tread and deck
--      lines, and every pad ring (primitive rings and, once the art is Ready, the mesh pads' glow
--      parts), adds no part, carries over to pads and homes built later (the Dock Pads upgrade,
--      refreshPads, refreshHomes), and clearPlot puts the default look back.
--   5. The shop view in the engine: a pass with id 0 shows COMING SOON and never offers a
--      prompt; prices read from a product-info table.
--   6. MarketplaceService has the calls and the event the Shop service uses. If a pass id has
--      been filled in, UserOwnsGamePassAsync is called once with a plain number user id (1) to
--      show the engine takes a number there; the result is info only (a task has no real
--      player, and the call may be refused in a task).
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.
--
-- Not covered here (needs a real Player; see the Studio play test): the join ownership check for
-- a real owner, the purchase prompt and PromptGamePassPurchaseFinished, the grant reaching the
-- player's attributes, the shop screen, the toast, and the beam colour and dock theme seen by the
-- client.

local MarketplaceService = game:GetService("MarketplaceService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local BOOT_WAIT_SECONDS = 5
local ART_WAIT_SECONDS = 90
local DEFAULT_RING = Color3.fromHex("#3FF0FF")
local DEFAULT_DECK = Color3.fromHex("#343A4E")
local DEFAULT_TREAD = Color3.fromHex("#5C6680")
-- shared/fleet/contract PLOT_DECK: the plot's deck plate part.
local PLOT_DECK = "Deck"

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

-- A deterministic text form of any value (tables with sorted keys), to compare two snapshots.
local function snapshot(value: any): string
	if type(value) ~= "table" then
		return typeof(value) .. ":" .. tostring(value)
	end
	local keys = {}
	for k in value do
		table.insert(keys, k)
	end
	table.sort(keys, function(a, b)
		return tostring(a) < tostring(b)
	end)
	local parts = {}
	for _, k in keys do
		table.insert(parts, tostring(k) .. "=" .. snapshot(value[k]))
	end
	return "{" .. table.concat(parts, ",") .. "}"
end

local function sameColour(a: Color3, b: Color3): boolean
	return math.abs(a.R - b.R) < 1 / 255 and math.abs(a.G - b.G) < 1 / 255 and math.abs(a.B - b.B) < 1 / 255
end

local shared = ReplicatedStorage:WaitForChild("TS", 5)
local serverTs = ServerScriptService:WaitForChild("TS", 5)
assert(shared and serverTs, "compiled game folders are missing")

-- 1. Boot.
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
	local r = remotes and remotes:FindFirstChild("EquipCosmetic")
	check(r ~= nil and r:IsA("RemoteEvent"), "remote EquipCosmetic is a RemoteEvent")
end)

local shopContent = load(shared, { "content", "generatedShop" })
local passes = load(shared, { "shop", "passes" })
local shopView = load(shared, { "shop", "view" })
local book = load(shared, { "registry", "book" })
local schema = load(shared, { "profile", "schema" })
local generated = load(shared, { "content", "generated" })
local collection = load(shared, { "content", "generatedCollection" })
local fleet = load(shared, { "fleet", "fleet" })
local upgrades = load(shared, { "training", "upgrades" })
-- Docks, not Shop or Registry: those import the profile service, which a smoke must not load.
local Docks = load(serverTs, { "services", "Docks" })
local DockHome = load(serverTs, { "services", "DockHome" })

-- 2. Shop content.
section("shop content", function()
	if not (shopContent and passes and book) then
		return
	end
	check(#shopContent.PASSES == 2, "two passes")
	for _, pass in shopContent.PASSES do
		check(#pass.cosmetics > 0, pass.key .. " unlocks cosmetics")
		local slot = nil
		local oneSlot = true
		for _, id in pass.cosmetics do
			local w = book.wearableOf(id)
			slot = slot or w.slot
			if w.slot ~= slot then
				oneSlot = false
			end
		end
		check(oneSlot, pass.key .. " unlocks cosmetics of one slot")
		check(passes.isPassLive(pass) == (pass.passId > 0), pass.key .. " is live only with an id above 0")
		print(string.format("info: %s pass id %d", pass.key, pass.passId))
	end
	check(passes.passById(0) == nil, "passById(0) finds nothing")
	local live = 0
	for _, pass in shopContent.PASSES do
		if pass.passId > 0 then
			live += 1
		end
	end
	check(#passes.livePasses() == live, "only passes with an id above 0 are ever checked")
end)

-- 3. Pass rules in the engine.
section("pass rules", function()
	if not (passes and book and schema and shopContent) then
		return
	end
	local state = { owned = {}, equipped = {} }
	for _, pass in shopContent.PASSES do
		if pass.passId == 0 then
			check(#passes.grantPass(state, pass.key, "purchase") == 0, pass.key .. " (id 0) grants nothing")
		end
	end
	check(#state.owned == 0, "nothing owned after id-0 grants")

	-- The same rules with one pass at id 0 and one at a real-looking id, so both kinds are checked
	-- whatever ids the content holds.
	local beamPass = passes.passOf("beam_pack")
	local dockPass = passes.passOf("dock_pack")
	local fixture = {
		{
			key = beamPass.key,
			passId = 0,
			displayName = beamPass.displayName,
			description = beamPass.description,
			cosmetics = beamPass.cosmetics,
		},
		{
			key = dockPass.key,
			passId = 123,
			displayName = dockPass.displayName,
			description = dockPass.description,
			cosmetics = dockPass.cosmetics,
		},
	}
	check(
		passes.passById(123, fixture) ~= nil and passes.passById(123, fixture).key == "dock_pack",
		"a real id is found"
	)
	check(passes.passById(0, fixture) == nil, "id 0 is not found in the fixture")
	check(#passes.livePasses(fixture) == 1, "only the fixture pass with a real id is live")
	local fixtureState = { owned = {}, equipped = {} }
	check(#passes.grantPass(fixtureState, "beam_pack", "purchase", false, fixture) == 0, "fixture id 0 grants nothing")
	check(
		#passes.grantPass(fixtureState, "dock_pack", "join", false, fixture) == #dockPass.cosmetics,
		"a real id grants without the debug flag"
	)
	if shopView then
		check(shopView.buyStateOf("beam_pack", {}, 99, fixture) == "unavailable", "fixture id 0 is never for sale")
		check(shopView.buyStateOf("dock_pack", {}, 99, fixture) == "buy", "a real id is for sale")
	end

	local granted = passes.grantPass(state, "beam_pack", "purchase", true)
	check(#granted == #passes.passOf("beam_pack").cosmetics, "a granted beam pack adds its cosmetics")
	check(state.equipped.beam == passes.passOf("beam_pack").cosmetics[1], "a purchase wears the first colour")
	passes.grantPass(state, "dock_pack", "join", true)
	check(state.equipped.dock == passes.passOf("dock_pack").cosmetics[1], "join mode wears into an empty dock slot")
	check(book.equip(state, "dock", "dock_void").ok, "a dock theme is worn through equip")
	local wrong = book.equip(state, "beam", "dock_void")
	check(wrong.ok == false and wrong.reason == "wrong_slot", "a dock theme cannot go in the beam slot")
	local worn = book.equippedIn(state, "dock")
	check(worn ~= nil and worn.id == "dock_void", "equippedIn reads the dock slot")
	local repaired = book.normalizeCosmetics(state)
	check(repaired.equipped.dock == "dock_void", "the save repair keeps the dock slot")
	local colours = book.beamCosmeticColours(state.equipped.beam)
	check(colours ~= nil, "a shop beam colour drives the beam colours")

	-- Passes never touch anything but the cosmetics.
	local p = schema.newProfile()
	p.scrap = 123456
	p.beamPower = 4321
	p.ledger.minted.tow_income = 200000
	p.ledger.burned.upgrade = 76544
	p.ledger.botsMinted = 1
	p.bots.a = {
		model = "scuttler_rustback",
		rarity = "R",
		size = 10000,
		muts = {},
		variant = "standard",
		bound = false,
		state = "owned",
		origin = "tow",
	}
	table.insert(p.docked, "a")
	p.registry.scuttler_rustback = { sizes = 1, variants = 1 }
	local cosmetics = p.cosmetics
	p.cosmetics = nil
	local before = snapshot(p)
	p.cosmetics = cosmetics
	for _, key in { "beam_pack", "dock_pack" } do
		passes.grantPass(p.cosmetics, key, "join", true)
		passes.grantPass(p.cosmetics, key, "purchase", true)
	end
	book.equip(p.cosmetics, "beam", "beam_teal")
	book.equip(p.cosmetics, "dock", "")
	p.cosmetics = nil
	check(snapshot(p) == before, "grants and equips leave Scrap, the ledger, Beam Power, bots and the book untouched")
end)

-- 4. Dock themes on eight full docks.
section("dock themes", function()
	if not (Docks and generated and fleet and upgrades and collection and shopContent) then
		return
	end
	local art = ReplicatedStorage:FindFirstChild("HaulbeamArt")
	local artReady = art ~= nil
		and waitFor(ART_WAIT_SECONDS, function()
			return art:GetAttribute("Ready") == true
		end)
	print("info: art Ready: " .. tostring(artReady))

	local dock = generated.DOCK
	local maxPads = upgrades.maxPadCount(dock)
	local theme = nil
	for _, c in shopContent.SHOP_COSMETICS do
		if c.slot == "dock" then
			theme = c
			break
		end
	end
	assert(theme, "no dock theme in content")
	local ring = Color3.fromHex(theme.mainHex)
	local deckColour = Color3.fromHex(theme.glowHex)

	for i = 0, dock.plotCount - 1 do
		Docks.clearPlot(i)
	end
	local baseline = Docks.dockPartCount()
	-- Theme first at the starting pad count, then grow to the most pads: new pads must match.
	for i = 0, dock.plotCount - 1 do
		Docks.setDockTheme(i, theme.mainHex, theme.glowHex)
	end
	check(Docks.dockPartCount() == baseline, "a theme adds no part")
	for i = 0, dock.plotCount - 1 do
		Docks.setPadCount(i, maxPads)
		local bots = {}
		for pad = 0, maxPads - 1 do
			table.insert(bots, {
				uid = string.format("smoke11a-%d-%d", i, pad),
				bot = fleet.placeholderBot(collection.PLACEHOLDER_ROLLS),
				pad = pad,
			})
		end
		Docks.renderBots(i, bots)
	end
	local used = Docks.dockPartCount()
	print(string.format("info: 8 full themed docks use %d parts (budget %d)", used, dock.serverPartBudget))
	check(used <= dock.serverPartBudget, "8 full themed docks are within the server part budget")

	local function ringsOf(plotModel: Instance): { BasePart }
		local out = {}
		for pad = 1, maxPads do
			local primitive = plotModel:FindFirstChild("PadRing" .. pad)
			if primitive and primitive:IsA("BasePart") then
				table.insert(out, primitive)
			end
			local padModel = plotModel:FindFirstChild("Pad" .. pad)
			if padModel and padModel:IsA("Model") then
				for _, d in padModel:GetDescendants() do
					if d:IsA("BasePart") and d:GetAttribute("Slot") == "glow" then
						table.insert(out, d)
					end
				end
			end
		end
		return out
	end

	local allThemed = true
	local ringCount = 0
	for i = 0, dock.plotCount - 1 do
		local plotModel = Docks.plot(i)
		local deck = plotModel:FindFirstChild(PLOT_DECK)
		if not (deck and deck:IsA("BasePart") and sameColour(deck.Color, deckColour)) then
			allThemed = false
		end
		local rings = ringsOf(plotModel)
		ringCount += #rings
		for _, part in rings do
			if not sameColour(part.Color, ring) then
				allThemed = false
			end
		end
	end
	check(ringCount >= dock.plotCount * maxPads, "every pad has a glow ring to paint")
	check(allThemed, "the deck and every pad ring (pads built after the theme too) wear the theme")

	-- The home's deck tread covers most of the deck, so it must follow the theme too.
	local function treadOf(plotModel: Instance): Texture?
		local deck = plotModel:FindFirstChild(PLOT_DECK)
		local tread = deck and deck:FindFirstChild("HomeTread")
		return if tread and tread:IsA("Texture") then tread else nil
	end
	local treads, treadsThemed = 0, 0
	for i = 0, dock.plotCount - 1 do
		local tread = treadOf(Docks.plot(i))
		if tread then
			treads += 1
			if not sameColour(tread.Color3, DEFAULT_TREAD) then
				treadsThemed += 1
			end
		end
	end
	print(string.format("info: %d plots have a deck tread, %d of them tinted for the theme", treads, treadsThemed))
	check(treadsThemed == treads, "every deck tread takes the theme's tint")

	-- The home mesh's deck lines (its glow slot) glow like the pad rings, so they take the ring
	-- colour. The four-part stand-in has none, so a place whose home mesh is not loaded has 0.
	local function linesOf(plotModel: Instance): { BasePart }
		local out = {}
		local home = plotModel:FindFirstChild("Home")
		if home then
			for _, d in home:GetDescendants() do
				if d:IsA("BasePart") and d:GetAttribute("Slot") == "glow" then
					table.insert(out, d)
				end
			end
		end
		return out
	end
	local lines, linesThemed = 0, 0
	for i = 0, dock.plotCount - 1 do
		for _, part in linesOf(Docks.plot(i)) do
			lines += 1
			if sameColour(part.Color, ring) then
				linesThemed += 1
			end
		end
	end
	print(string.format("info: %d home deck-line parts, %d of them in the theme's ring colour", lines, linesThemed))
	check(linesThemed == lines, "the home's deck lines take the theme's ring colour")
	-- A home rebuilt after the theme (the mesh swapped in late) comes out in the theme.
	if DockHome and lines > 0 then
		local home0 = Docks.plot(0):FindFirstChild("Home")
		if home0 then
			home0:Destroy()
		end
		DockHome.refreshHomes()
		local rebuilt = linesOf(Docks.plot(0))
		local rebuiltThemed = #rebuilt > 0
		for _, part in rebuilt do
			if not sameColour(part.Color, ring) then
				rebuiltThemed = false
			end
		end
		check(rebuiltThemed, "a home rebuilt by refreshHomes keeps the theme on its deck lines")
	end

	-- The mesh swap keeps the theme.
	Docks.refreshPads()
	local afterSwap = true
	for _, part in ringsOf(Docks.plot(0)) do
		if not sameColour(part.Color, ring) then
			afterSwap = false
		end
	end
	check(afterSwap, "pads rebuilt by refreshPads keep the theme")

	for i = 0, dock.plotCount - 1 do
		Docks.clearPlot(i)
	end
	local reset = true
	for i = 0, dock.plotCount - 1 do
		local plotModel = Docks.plot(i)
		local tread = treadOf(plotModel)
		if tread and not sameColour(tread.Color3, DEFAULT_TREAD) then
			reset = false
		end
		local deck = plotModel:FindFirstChild(PLOT_DECK)
		if not (deck and deck:IsA("BasePart") and sameColour(deck.Color, DEFAULT_DECK)) then
			reset = false
		end
		for _, part in ringsOf(plotModel) do
			if not sameColour(part.Color, DEFAULT_RING) then
				reset = false
			end
		end
		for _, part in linesOf(plotModel) do
			if not sameColour(part.Color, DEFAULT_RING) then
				reset = false
			end
		end
		if plotModel:GetAttribute("ThemeRing") ~= "" then
			reset = false
		end
	end
	check(reset, "clearPlot puts the default deck, tread, deck-line and ring colours back")
end)

-- 5. Shop view.
section("shop view", function()
	if not (shopView and shopContent) then
		return
	end
	-- A roblox-ts Map is a plain table at run time (get is a field read).
	local prices = {}
	for _, pass in shopContent.PASSES do
		prices[pass.key] = 99
	end
	local rows = shopView.shopRows({}, { beam = "", dock = "" }, prices)
	for _, row in rows do
		local pass = passes.passOf(row.key)
		if pass.passId == 0 then
			check(row.buyText == "COMING SOON" and row.canPrompt == false, row.key .. " (id 0) is not for sale")
		else
			check(row.canPrompt == true, row.key .. " is for sale")
		end
	end
	check(shopView.priceFromInfo({ IsForSale = true, PriceInRobux = 99 }) == 99, "a price reads from product info")
	check(shopView.priceFromInfo({ IsForSale = false }) == "offsale", "an off-sale pass reads as off sale")
end)

-- 6. MarketplaceService surface.
section("marketplace", function()
	check(typeof(MarketplaceService.UserOwnsGamePassAsync) == "function", "UserOwnsGamePassAsync exists")
	check(typeof(MarketplaceService.PromptGamePassPurchase) == "function", "PromptGamePassPurchase exists")
	check(typeof(MarketplaceService.GetProductInfoAsync) == "function", "GetProductInfoAsync exists")
	check(
		typeof(MarketplaceService.PromptGamePassPurchaseFinished) == "RBXScriptSignal",
		"PromptGamePassPurchaseFinished is a signal"
	)
	if not passes then
		return
	end
	local live = passes.livePasses()
	if #live == 0 then
		print("info: no pass id filled in yet; no ownership call made")
		return
	end
	local ok, result = pcall(function()
		return MarketplaceService:UserOwnsGamePassAsync(1, live[1].passId)
	end)
	print(string.format("info: UserOwnsGamePassAsync(1, %d) -> %s %s", live[1].passId, tostring(ok), tostring(result)))
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
