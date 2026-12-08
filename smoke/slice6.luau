-- Slice 6 smoke test for the TEST place: "Weather and mutations". Run with scripts/smoke-test.sh
-- after publish-test.sh. A Luau Execution task has no players, so every check requires the
-- modules directly and calls them without a Player:
--   1. The place boots (the server script, or boot() called here).
--   2. The weather pick for 10 fixed slots matches the golden values from the independent Python
--      reference (tools/py/ref_rng.py weather_pick, copied below from tests/specs/weather-golden.ts):
--      hash32("wx:" + slot) % 10000 over the launch-week table,
--      with the prime-time and weekend rules. Checked through the shared schedule and through
--      @haulbeam/utc-schedule directly, so the engine's string and integer handling is covered.
--   3. The Weather service mirrors the weather in force on Workspace (WeatherId), and it agrees
--      with the shared schedule at the server's clock.
--   4. Every table the roller and the odds viewer use sums to exactly 10,000 bp (weather tables,
--      their rules, the base mutation table and every boosted one), and the roll source gives
--      the boosted table inside a window and the base table outside it.
--   5. Live wrecks carry a server-side roll with a mutation list (rolled with the weather
--      source), each list within the per-bot limit and made of distinct spawnable ids.
--   6. Income: no mutations earns as before; Frosted is +25%; three big mutations cap at +300%.
--   7. A docked bot with mutations gets the Mutations attribute clients read for its look.
--   8. The client's mutation look (required here from StarterPlayerScripts) keeps every model,
--      from its uploaded mesh and from the primitive fallback, at Epic (with the rarity shell) and
--      at Common (where the mutation shell is built), within 12 objects with three mutations and
--      at most 12 aura particles. Void-Touched and Frosted full looks get exactly one mutation
--      shell when the bot has room and none beside the Epic shell; remove() takes the shell away
--      and puts every part's colour and material back. In Lite it adds no part, particle or light.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local StarterPlayer = game:GetService("StarterPlayer")
local Workspace = game:GetService("Workspace")

local BOOT_WAIT_SECONDS = 5
local ART_WAIT_SECONDS = 90
local SPAWN_WAIT_SECONDS = 25
local MAX_BOT_OBJECTS = 12
local MAX_PARTICLES = 12
-- 2026-12-07 10:10 UTC opens a Solar Flare window (golden pick below).
local SOLAR_START = 1796638200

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
local starterScripts = StarterPlayer:WaitForChild("StarterPlayerScripts", 5)
local clientTs = starterScripts and starterScripts:WaitForChild("TS", 5)
assert(shared and packages and serverTs and clientTs, "compiled game folders are missing")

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
end)

local rng = load(packages, { "rng", "src" })
local utc = load(packages, { "utc-schedule", "src" })
local weatherContent = load(shared, { "content", "generatedWeather" })
local collection = load(shared, { "content", "generatedCollection" })
local generated = load(shared, { "content", "generated" })
local schedule = load(shared, { "weather", "schedule" })
local mutations = load(shared, { "weather", "mutations" })
local rollSource = load(shared, { "weather", "rollSource" })
local contract = load(shared, { "weather", "contract" })
local income = load(shared, { "economy", "income" })
local looks = load(shared, { "collection", "looks" })
local Collection = load(serverTs, { "services", "Collection" })
local Docks = load(serverTs, { "services", "Docks" })
local builder = load(serverTs, { "services", "BotBuilder" })
local MutationLook = load(clientTs, { "controllers", "MutationLook" })

-- 2. Golden weather picks: { unix time, slot, roll, weather }, copied from tests/specs/weather-golden.ts
-- (written by tools/py/ref_rng.py); keep the two in step.
local GOLDEN = {
	{ 1796637780, 2994396, 1258, "clear" },
	{ 1796638380, 2994397, 8877, "solar_flare" },
	{ 1796638980, 2994398, 1888, "clear" },
	{ 1796639580, 2994399, 9507, "solar_flare" },
	{ 1796640180, 2994400, 6180, "ion_storm" },
	{ 1796652000, 2994420, 3222, "ion_storm" },
	{ 1796691600, 2994486, 8966, "solar_flare" },
	{ 1797084000, 2995140, 4922, "void_eclipse" },
	{ 1797123900, 2995206, 1989, "void_eclipse" },
	{ 1797084600, 2995141, 2541, "clear" },
}

section("weather pick for 10 fixed slots", function()
	if not (schedule and utc and rng) then
		return
	end
	for _, g in GOLDEN do
		local t, slot, roll, id = g[1], g[2], g[3], g[4]
		local now = schedule.weatherAt(t)
		check(
			now.slot.slot == slot and now.slot.roll == roll and now.slot.id == id,
			string.format(
				"slot %d picks %s (roll %d; got %s, roll %s)",
				slot,
				id,
				roll,
				tostring(now.slot.id),
				tostring(now.slot.roll)
			)
		)
		check(rng.hash32("wx:" .. slot) % 10000 == roll, string.format('hash32("wx:%d") %% 10000 == %d', slot, roll))
		check(utc.slotKey("wx:", slot) == "wx:" .. slot, "slot key for " .. slot)
	end
end)

-- 3. The server's weather mirror.
section("weather service", function()
	if not (schedule and contract) then
		return
	end
	local seen = waitFor(5, function()
		return Workspace:GetAttribute(contract.WEATHER_ATTR.id) ~= nil
	end)
	check(seen, "Workspace has the WeatherId attribute")
	local before = schedule.activeWeatherAt(Workspace:GetServerTimeNow())
	local mirrored = Workspace:GetAttribute(contract.WEATHER_ATTR.id)
	local after = schedule.activeWeatherAt(Workspace:GetServerTimeNow() + 1.5)
	check(
		mirrored == before or mirrored == after,
		string.format("WeatherId (%s) matches the schedule (%s)", tostring(mirrored), tostring(before))
	)
	print("info: weather now " .. tostring(before))
end)

-- 4. Tables and the roll source.
local function sumsTo10000(entries): boolean
	local weights = {}
	for _, e in entries do
		table.insert(weights, e.weight)
	end
	return rng.checkBasisPoints(weights) == nil
end

section("roll tables", function()
	if not (weatherContent and rollSource and rng) then
		return
	end
	for name, t in weatherContent.WEATHER_TABLES do
		check(sumsTo10000(t.table), "weather table " .. name .. " sums to 10,000")
		for i, rule in t.rules do
			if rule.table then
				check(sumsTo10000(rule.table), string.format("weather table %s rule %d sums to 10,000", name, i))
			end
		end
	end
	check(sumsTo10000(weatherContent.MUTATION_BASE_TABLE), "the base mutation table sums to 10,000")
	for weather, t in weatherContent.MUTATION_BOOSTED_TABLES do
		check(sumsTo10000(t), "the " .. weather .. " mutation table sums to 10,000")
	end
	local during = rollSource.weatherRollTableSource:tablesFor({ zone = "dock_ring", now = SOLAR_START + 10 })
	check(
		during.mutations == weatherContent.MUTATION_BOOSTED_TABLES.solar_flare,
		"inside a Solar Flare window the roll uses its boosted table"
	)
	local after = rollSource.weatherRollTableSource:tablesFor({ zone = "dock_ring", now = SOLAR_START + 300 })
	check(after.mutations == weatherContent.MUTATION_BASE_TABLE, "outside the window the roll uses the base table")
end)

-- 5. Live wrecks carry a mutation list.
section("live rolls", function()
	if not (Collection and mutations and weatherContent) then
		return
	end
	local feed = ReplicatedStorage:FindFirstChild("WreckFeed")
	local found = waitFor(SPAWN_WAIT_SECONDS, function()
		return feed ~= nil and #feed:GetChildren() > 0
	end)
	check(found, "wrecks are drifting")
	if not (found and feed) then
		return
	end
	local maxPerBot = weatherContent.MUTATION_SETTINGS.maxPerBot
	for _, node in feed:GetChildren() do
		local roll = Collection.peekRoll(node.Name)
		if roll == nil then
			fail("wreck " .. node.Name .. " has no roll")
			continue
		end
		local muts = roll.muts
		check(type(muts) == "table", "wreck " .. node.Name .. " was rolled with a mutation table")
		if type(muts) == "table" then
			local seenIds = {}
			local ok = #muts <= maxPerBot
			for _, id in muts do
				ok = ok and mutations.isMutationId(id) and not seenIds[id] and id ~= "echo"
				seenIds[id] = true
			end
			check(ok, "wreck " .. node.Name .. " mutations are distinct spawnable ids within the limit")
		end
	end
end)

local function botOf(muts, rarity, model)
	return {
		model = model or "scuttler_rustback",
		rarity = rarity or "C",
		size = 10000,
		muts = muts,
		variant = "standard",
		bound = false,
		state = "owned",
		origin = "tow",
	}
end

-- 6. Income.
section("income", function()
	if not (income and generated) then
		return
	end
	local economy = generated.ECONOMY
	local plain = income.botRateBp(botOf({}), economy)
	check(plain == economy.baseByRarity.C * 10000, "no mutations earns the base rate")
	check(income.botRateBp(botOf({ "frosted" }), economy) == plain * 1.25, "Frosted earns +25%")
	check(
		income.botRateBp(botOf({ "void_touched", "solar_flared", "ionized" }), economy) == plain * 4,
		"Void-Touched + Solar-Flared + Ionized is capped at +300%"
	)
	check(income.botRateBp(botOf({ "glitter" }), economy) == plain, "an unknown mutation earns nothing")
end)

-- 7. The Mutations attribute on a docked bot (plot 8, which a smoke run has to itself).
section("dock attribute", function()
	if not (Docks and contract and generated) then
		return
	end
	local plot = 7
	Docks.renderBots(plot, { { uid = "smoke6", bot = botOf({ "frosted", "ionized" }), pad = 0 } })
	local plots = Workspace:FindFirstChild("HaulbeamDocks")
	local model = plots and plots:FindFirstChild("Plot8") and plots.Plot8:FindFirstChild("Bots")
	model = model and model:FindFirstChild("smoke6")
	check(model ~= nil, "the bot is on the pad")
	if model then
		check(
			model:GetAttribute(contract.BOT_MUTATIONS_ATTR) == "frosted,ionized",
			"the bot carries Mutations = frosted,ionized"
		)
	end
	Docks.clearPlot(plot)
end)

-- 8. The client's mutation look on every model, mesh and fallback.
local function partsOf(model: Model): { BasePart }
	local out = {}
	for _, d in model:GetDescendants() do
		if d:IsA("BasePart") then
			table.insert(out, d)
		end
	end
	return out
end

local function particlesOf(model: Model): number
	local n = 0
	for _, d in model:GetDescendants() do
		if d:IsA("ParticleEmitter") then
			n += d.Rate * d.Lifetime.Max
		end
	end
	return n
end

local function lightsOf(model: Model): number
	local n = 0
	for _, d in model:GetDescendants() do
		if d:IsA("Light") then
			n += 1
		end
	end
	return n
end

-- A full look with one of these mutations has an overlay shell, if the bot has room for it.
local function wantsShell(combo: string): boolean
	return string.find(combo, "void_touched", 1, true) ~= nil or string.find(combo, "frosted", 1, true) ~= nil
end

local function shellsOf(model: Model): number
	local n = 0
	for _, d in model:GetDescendants() do
		if d:IsA("BasePart") and d.Name == "MutationShell" then
			n += 1
		end
	end
	return n
end

section("mutation look", function()
	if not (MutationLook and builder and collection and looks) then
		return
	end
	waitFor(ART_WAIT_SECONDS, function()
		local f = ReplicatedStorage:FindFirstChild("HaulbeamArt")
		return f ~= nil and f:GetAttribute("Ready") == true
	end)
	local budget = looks.PulseBudget.new()
	local combos = { "void_touched,frosted,ionized", "frosted,rusted_gold,solar_flared", "ionized" }
	-- Epic has a rarity shell, so the mutation shell is left out; Common has none, so the
	-- mutation shell is cloned, sized and removed.
	local rarities = { "E", "C" }
	local shellsSeen = 0
	-- Hundreds of checks here: print only failures, then one summary line, so the log stays well
	-- inside what smoke-test.sh reads back.
	local passed = 0
	local function quietCheck(ok: boolean, message: string)
		if ok then
			passed += 1
		else
			fail(message)
		end
	end
	for _, row in collection.BOT_MODELS do
		for _, mode in { "mesh", "fallback" } do
			for _, rarity in rarities do
				local sources = if mode == "fallback" then {} else nil
				local ok, built = pcall(builder.buildBot, row.id, rarity, 10000, "standard", sources)
				if not ok then
					fail(string.format("%s (%s, %s) builds: %s", row.id, mode, rarity, tostring(built)))
					continue
				end
				local model = built.model
				model.Parent = Workspace
				local own = partsOf(model)
				local primaries = 0
				for _, p in own do
					if p:GetAttribute("Slot") == "primary" then
						primaries += 1
					end
				end
				local rarityExtras = looks.lookExtraObjects(rarity, primaries)
				local paints = {}
				for i, p in own do
					paints[i] = { color = p.Color, material = p.Material }
				end
				local worst = 0
				for _, combo in combos do
					for _, lite in { false, true } do
						model:SetAttribute("Mutations", combo)
						local applied = MutationLook.applyMutationLook(model, own, lite, budget, rarityExtras)
						local total = #partsOf(model) + rarityExtras
						worst = math.max(worst, total)
						local tag =
							string.format("%s (%s, %s, %s, lite %s)", row.id, mode, rarity, combo, tostring(lite))
						quietCheck(total <= MAX_BOT_OBJECTS, tag .. " is within 12 objects with every shell counted")
						quietCheck(particlesOf(model) <= MAX_PARTICLES + 1e-6, tag .. " has at most 12 aura particles")
						local shells = shellsOf(model)
						local expectShell = not lite
							and wantsShell(combo)
							and rarityExtras == 0
							and primaries > 0
							and #own + 1 <= MAX_BOT_OBJECTS
						quietCheck(
							shells == (if expectShell then 1 else 0),
							string.format("%s has %d mutation shell(s)", tag, if expectShell then 1 else 0)
						)
						shellsSeen += shells
						if lite then
							quietCheck(
								#partsOf(model) == #own and particlesOf(model) == 0 and lightsOf(model) == 0,
								tag .. " adds no part, particle or light in Lite"
							)
						end
						applied.remove()
						local restored = #partsOf(model) == #own and shellsOf(model) == 0
						for i, p in own do
							restored = restored and p.Color == paints[i].color and p.Material == paints[i].material
						end
						quietCheck(restored, tag .. " removes its shell and puts every part's colour and material back")
					end
				end
				print(
					string.format(
						"info: %s (%s, %s) worst objects with a mutation look %d",
						row.id,
						mode,
						rarity,
						worst
					)
				)
				model:Destroy()
			end
		end
	end
	print(string.format("ok: %d mutation look checks passed (only failures are printed)", passed))
	check(shellsSeen > 0, "the mutation shell was built at least once (not a vacuous pass)")
	check(budget:inUse() == 0, "every pulse slot was given back")
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d checks failed", #failures))
return false
