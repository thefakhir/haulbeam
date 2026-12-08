-- Slice 2 smoke test for the TEST place: "Your fleet earns". Run with scripts/smoke-test.sh after
-- publish-test.sh. A Luau Execution task has no players, so every check requires the modules
-- directly and calls them without a Player:
--   1. The place boots (the server script, or boot() called here) and the fleet remotes exist:
--      ClaimOffline, SetLite, PerfReport, SetFadeBots, EvictBot and the EvictResult event.
--   2. Profiles: ProfileStore 1.0.3 loads; the profile wrapper opens a v1 fixture through
--      ProfileStore's own Mock store (never the real Profiles_v1), calls AddUserId, sets a session
--      nonce and passes the ledger audit; a save with schema > LATEST is refused and left
--      unchanged; the migrations runner applies a test-only step.
--   3. DataStore request rate limits (day-1 item 11): SetRateLimitForRequestType accepts the
--      limits in DataStoreLimits (GetAsync, SetIncrementAsync; UpdateAsync is refused by Roblox).
--   4. After AssetLoader is Ready, BotBuilder builds the placeholder bot (scuttler_rustback) and
--      the scrap cluster prop from their uploaded meshes, within 12 parts, at size 1.0 and 2.2,
--      with a PrimaryPart and a reveal order on every part.
--   5. Eight full docks (8 plots x 6 bots) stay within the server part budget, every pad has its
--      Glow ring, every bot stands on its pad, and every dock has its home gate and name sign,
--      none of which collides.
--   6. Income and offline maths, and the ledger invariants with a freeze on a large gap.
--   7. Debug commands are off unless this universe is listed in content/flags.json5.
--   8. Evict: a docked bot is burned through the ledger under the "evict" sink, the income drops
--      by its rate, the ledger audit holds, and a frozen profile is refused.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local BOOT_WAIT_SECONDS = 5
local ART_WAIT_SECONDS = 60
local REMOTE_NAMES = {
	"TowLock",
	"TowDrop",
	"DockClaim",
	"TowEvent",
	"ClaimOffline",
	"SetLite",
	"PerfReport",
	"SetFadeBots",
	"EvictBot",
	"EvictResult",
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
local session = load(shared, { "profile", "session" })
local migrate = load(shared, { "profile", "migrate" })
local ids = load(shared, { "ids" })
local fleet = load(shared, { "fleet", "fleet" })
local income = load(shared, { "economy", "income" })
local ledger = load(packages, { "ledger", "src" })

-- 2. Profiles.
section("profiles", function()
	local include = ReplicatedStorage:WaitForChild("rbxts_include", 5)
	local psModule = include
		and include:FindFirstChild("node_modules")
		and include.node_modules:FindFirstChild("@rbxts")
		and include.node_modules["@rbxts"]:FindFirstChild("profile-store")
	local ProfileStore = psModule and load(psModule, { "src" })
	check(ProfileStore ~= nil and type(ProfileStore.New) == "function", "ProfileStore loads and has New")
	if not (ProfileStore and schema and session and migrate and ids and fleet and generated and ledger) then
		return
	end

	-- A separate store name, and only its Mock: nothing here reads or writes Profiles_v1.
	local store = ProfileStore.New("SmokeProfiles_v1", schema.newProfile())
	local key = "P_smoke_" .. tostring(math.random(1, 1e9))

	-- The v1 fixture: a frozen save with two bots on pads, Scrap and a matching ledger.
	local fixture = schema.newProfile()
	fixture.scrap = 150
	fixture.ledger.minted = { tow_income = 120, offline = 30 }
	fixture.ledger.botsMinted = 2
	fixture.bots = {
		a1 = fleet.placeholderBot(collection.PLACEHOLDER_ROLLS),
		a2 = fleet.placeholderBot(collection.PLACEHOLDER_ROLLS),
	}
	fixture.docked = { "a1", "a2" }
	local savedLastSeen = os.time() - 3600
	fixture.lastSeen = savedLastSeen

	local profile = store.Mock:StartSessionAsync(key)
	check(profile ~= nil, "Mock StartSessionAsync returns a profile")
	if not profile then
		return
	end
	profile.Data = fixture
	local opened = session.openProfile(profile, 4242, { ids = ids.CountingIds.new("smoke"), nowUnix = os.time })
	check(opened.ok == true, "the v1 fixture opens")
	if opened.ok then
		check(table.find(profile.UserIds, 4242) ~= nil, "AddUserId recorded the user id")
		check(profile.Data.sessionNonce == "smoke1", "a session nonce is set")
		check(opened.lastSeenBefore == savedLastSeen, "the saved lastSeen is kept for offline income")
		check(opened.session:frozen() == false, "the fixture passes the ledger audit")
		check(profile.Data.settings ~= nil and profile.Data.settings.lite == "auto", "Reconcile kept the settings")
		-- A large Scrap gap is frozen and the last good copy restored.
		profile.Data.scrap += 50000
		check(opened.session:check() == "freeze", "a large Scrap gap freezes")
		check(
			profile.Data.scrap == 150 and profile.Data.frozenReason ~= nil,
			"the last good copy is restored and frozen"
		)
	end
	profile:EndSession()

	-- A save from a newer build is refused before anything touches it.
	local future = store.Mock:StartSessionAsync(key .. "_future")
	if future then
		future.Data = { schema = schema.LATEST_SCHEMA + 1, scrap = 77, futureField = "keep" }
		local refused = session.openProfile(future, 4243, { ids = ids.CountingIds.new("f"), nowUnix = os.time })
		check(refused.ok == false and refused.reason == "future_schema", "schema > LATEST is refused")
		check(
			future.Data.schema == schema.LATEST_SCHEMA + 1
				and future.Data.scrap == 77
				and future.Data.futureField == "keep"
				and future.Data.ledger == nil,
			"the refused save is left unchanged (no Reconcile)"
		)
		check(table.find(future.UserIds, 4243) == nil, "a refused save gets no AddUserId")
		future:EndSession()
	else
		fail("Mock StartSessionAsync for the future-schema save")
	end

	-- The migrations runner, with a test-only step from schema 1 to 2.
	local steps = {
		[1] = function(data)
			data.schema = 2
			data.migrated = true
			return data
		end,
	}
	local result = migrate.migrateProfile({ schema = 1 }, 2, steps)
	check(result.kind == "ok" and result.steps == 1 and result.data.migrated == true, "migrations run in order")
	local gap = migrate.migrateProfile({ schema = 1 }, 3, steps)
	check(gap.kind == "corrupt", "a missing migration step is refused")
end)

-- 3. DataStore request rate limits.
section("datastore limits", function()
	local limits = load(serverTs, { "services", "DataStoreLimits" })
	if not limits then
		return
	end
	for _, r in limits.applyDataStoreLimits() do
		check(
			r.ok,
			"SetRateLimitForRequestType("
				.. r.requestType
				.. ") is accepted"
				.. (if r.ok then "" else ": " .. tostring(r.error))
		)
	end
end)

-- 4. BotBuilder, after the art has loaded (Boot starts AssetLoader in its own thread).
section("bot builder", function()
	local builder = load(serverTs, { "services", "BotBuilder" })
	if not (builder and generated) then
		return
	end
	local artReady = waitFor(ART_WAIT_SECONDS, function()
		local art = ReplicatedStorage:FindFirstChild("HaulbeamArt")
		return art ~= nil and art:GetAttribute("Ready") == true
	end)
	check(artReady, "ReplicatedStorage.HaulbeamArt is Ready")
	local small = builder.buildBot("scuttler_rustback", "C", 10000)
	print("info: scuttler_rustback template source: " .. small.source)
	check(small.source == "asset-loader", "the placeholder bot is the uploaded scuttler_rustback mesh")
	check(builder.partCount(small.model) <= generated.DOCK.maxPartsPerBot, "the bot is within 12 parts")
	check(builder.partCount(small.model) >= 1, "the bot has its parts")
	check(small.model.PrimaryPart ~= nil, "the bot has a PrimaryPart (the client waits for it)")
	local ordered = true
	for _, d in small.model:GetDescendants() do
		if d:IsA("BasePart") and typeof(d:GetAttribute("RevealOrder")) ~= "number" then
			ordered = false
		end
	end
	check(ordered, "every bot part has a RevealOrder")
	local glow = 0
	for _, d in small.model:GetDescendants() do
		if d:IsA("BasePart") and d:GetAttribute("Slot") == "glow" then
			glow += 1
		end
	end
	check(glow >= 1, "the bot has eyes in the glow slot")
	local big = builder.buildBot("scuttler_rustback", "C", 22000)
	local _, smallSize = small.model:GetBoundingBox()
	local _, bigSize = big.model:GetBoundingBox()
	check(bigSize.Y > smallSize.Y * 2, "a 2.2x bot is scaled up")
	check(builder.partCount(big.model) <= generated.DOCK.maxPartsPerBot, "the 2.2x bot is within 12 parts")
	local scrap = builder.cloneTemplate(builder.SCRAP_CLUSTER_ASSET)
	check(builder.partCount(scrap.model) >= 1, "the scrap cluster prop builds (" .. scrap.source .. ")")
	check(scrap.source == "asset-loader", "the scrap cluster is the uploaded pickup_scrap_cluster mesh")
	small.model:Destroy()
	big.model:Destroy()
	scrap.model:Destroy()
end)

-- 5. Eight full docks within the server part budget, with no stand-in block.
section("docks", function()
	local docks = load(serverTs, { "services", "Docks" })
	if not (docks and generated and fleet) then
		return
	end
	local dock = generated.DOCK
	for i = 0, dock.plotCount - 1 do
		local bots = {}
		for pad = 0, dock.padCount - 1 do
			table.insert(bots, {
				uid = string.format("smoke-%d-%d", i, pad),
				bot = fleet.placeholderBot(collection.PLACEHOLDER_ROLLS),
				pad = pad,
			})
		end
		docks.renderBots(i, bots, bots[1].uid, workspace:GetServerTimeNow())
	end
	local total = docks.dockPartCount()
	print(string.format("info: 8 full docks use %d parts (budget %d)", total, dock.serverPartBudget))
	check(total <= dock.serverPartBudget, "8 full docks are within the server part budget")
	local root = docks.docksRoot()
	local botModels, impostors, rings = 0, 0, 0
	local standing = true
	local rated = true
	for i = 0, dock.plotCount - 1 do
		local plot = root:FindFirstChild("Plot" .. (i + 1))
		if plot then
			local impostor = plot:FindFirstChild("Impostor")
			if impostor and impostor:IsA("BasePart") then
				impostors += 1
			end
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
				if type(m:GetAttribute("RateBp")) ~= "number" then
					rated = false
				end
				-- The bot stands on its pad: its lowest point is at the pad top (legs splay a little).
				local padIndex = m:GetAttribute("Pad") or 0
				local pad = plot:FindFirstChild("Pad" .. tostring(padIndex + 1))
				local cf, size = m:GetBoundingBox()
				local bottom = cf.Position.Y - size.Y / 2
				if pad then
					-- The pad's top: the bounding box of the primitive disc or of the pad mesh.
					local padTop = 0
					if pad:IsA("Model") then
						local padCf, padSize = pad:GetBoundingBox()
						padTop = padCf.Position.Y + padSize.Y / 2
					elseif pad:IsA("BasePart") then
						-- An upright cylinder: its height is Size.X.
						padTop = pad.Position.Y + pad.Size.X / 2
					end
					if bottom < padTop - 0.2 or bottom > padTop + 0.5 then
						standing = false
						print(string.format("info: %s bottom %.2f, pad top %.2f", m.Name, bottom, padTop))
					end
				else
					standing = false
					print("info: " .. m.Name .. " has no pad")
				end
				local n = 0
				for _, d in m:GetDescendants() do
					if d:IsA("BasePart") then
						n += 1
					end
				end
				if n > dock.maxPartsPerBot then
					fail(m.Name .. " has " .. n .. " parts")
				end
			end
		end
	end
	check(botModels == dock.plotCount * dock.padCount, "every pad of every dock holds a bot")
	check(impostors == 0, "no dock has a stand-in Impostor block (far docks keep their bots)")
	check(rings == dock.plotCount * dock.padCount, "every pad has a Glow ring")
	check(standing, "every bot stands on its pad (not sunk into the deck or floating)")
	-- The home dock look: every plot has its gate (the dock_home mesh, or its stand-in) and a name
	-- sign with a SurfaceGui; none of it collides.
	local homes, signs, solidHomeParts = 0, 0, 0
	for i = 0, dock.plotCount - 1 do
		local plot = root:FindFirstChild("Plot" .. (i + 1))
		local home = plot and plot:FindFirstChild("Home")
		if home and home:IsA("Model") then
			homes += 1
			for _, d in home:GetDescendants() do
				if d:IsA("BasePart") and (d.CanCollide or d.CanQuery or d.CanTouch) then
					solidHomeParts += 1
				end
			end
			print(string.format("info: Plot%d home is %s", i + 1, tostring(home:GetAttribute("HomeSource"))))
		end
		local sign = plot and plot:FindFirstChild("HomeSign")
		if sign and sign:IsA("BasePart") and sign:FindFirstChildWhichIsA("SurfaceGui") then
			signs += 1
		end
	end
	check(homes == dock.plotCount, "every dock has its home gate")
	check(signs == dock.plotCount, "every dock has a name sign")
	check(solidHomeParts == 0, "the home gate never collides, is queried or touched")
	check(rated, "every bot carries its income (RateBp) for the evict dialog")
	for i = 0, dock.plotCount - 1 do
		docks.clearPlot(i)
	end
end)

-- 6. Income, offline and the ledger.
section("economy", function()
	if not (income and generated and fleet and ledger and schema and ids) then
		return
	end
	local data = schema.newProfile()
	local uids = ids.CountingIds.new("e")
	for _ = 1, 6 do
		fleet.rebootBot(
			data,
			fleet.placeholderBot(collection.PLACEHOLDER_ROLLS),
			uids,
			{ padCount = 6, storageCap = 300 }
		)
	end
	local rate = income.dockRateBp(data, generated.ECONOMY)
	check(rate == 6 * generated.ECONOMY.baseByRarity.C * 10000, "six Common bots on pads earn 6 x base per second")
	check(data.beamPower == 6, "each tow added one Beam Power")
	local step = income.accrue(0, rate, 10)
	check(step.scrap == 60 and step.carryBp == 0, "ten seconds at that rate earn 60 Scrap")
	local capped = income.offlineEarnings(rate, 100000, generated.ECONOMY)
	check(capped == 86400, "offline income is 50% and capped at 8 h (got " .. tostring(capped) .. ")")
	local audit = ledger.audit(data, schema.botCount(data))
	check(audit.ok, "the bot ledger matches the fleet")
	data.scrap += 5000
	check(
		ledger.respond(ledger.audit(data, schema.botCount(data)), data.scrap, false) == "freeze",
		"an unledgered 5000 Scrap freezes"
	)
end)

-- 7. Debug commands.
section("debug", function()
	if not generated then
		return
	end
	local listed = table.find(generated.DEBUG_UNIVERSE_IDS, game.GameId) ~= nil
	print(
		"info: debug commands "
			.. (if listed then "may run in this universe (owner only)" else "are off in this universe")
	)
	local TextChatService = game:GetService("TextChatService")
	local cmd = TextChatService:FindFirstChild("HaulbeamGrant")
	-- The smoke test runs only in the TEST experience, which must be listed: an empty list would
	-- make the commands dead and the old "exists only where listed" check pass with nothing.
	check(listed, "this (TEST) universe is listed in DEBUG_UNIVERSE_IDS")
	check(cmd ~= nil, "the debug commands exist in the TEST universe")
end)

-- 8. Evict.
section("evict", function()
	local evict = load(shared, { "fleet", "evict" })
	if not (evict and income and generated and fleet and ledger and schema and ids) then
		return
	end
	local data = schema.newProfile()
	local uids = ids.CountingIds.new("v")
	for _ = 1, 4 do
		fleet.rebootBot(
			data,
			fleet.placeholderBot(collection.PLACEHOLDER_ROLLS),
			uids,
			{ padCount = 6, storageCap = 300 }
		)
	end
	local before = income.dockRateBp(data, generated.ECONOMY)
	local uid = data.docked[2]
	local rate = income.botRateBp(data.bots[uid], generated.ECONOMY)
	local result = evict.evictBot(data, uid)
	check(result.ok == true, "a docked bot is evicted")
	check(data.bots[uid] == nil and #data.docked == 3, "the bot leaves the profile and its pad")
	check(data.ledger.botsBurned == 1 and (data.ledger.botsBurnedBy or {}).evict == 1, "the burn is booked under evict")
	check(income.dockRateBp(data, generated.ECONOMY) == before - rate, "the dock income drops by the bot's rate")
	check(ledger.audit(data, schema.botCount(data)).ok, "the ledger audit holds after an eviction")
	data.frozenReason = "smoke"
	local frozen = evict.evictBot(data, data.docked[1])
	check(frozen.ok == false and frozen.reason == "frozen", "a frozen profile cannot evict")
end)

if #failures == 0 then
	print("SMOKE PASS")
end
return #failures == 0
