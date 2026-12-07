-- Slice 9a smoke test for the TEST place: live config (Config_v1/flags). Run with
-- scripts/smoke-test.sh after publish-test.sh. A Luau Execution task has no players, so every
-- check requires the modules directly. It never writes the live Config_v1/flags entry (every TEST
-- server follows it) and never publishes to the "flags" MessagingService topic.
--   1. The place boots and the Flags service runs: its first Config_v1 read is applied (waited for,
--      up to LOAD_WAIT_SECONDS), flag() answers with a boolean, the live config is readable and
--      this server is not retiring.
--   2. The parser takes a value shaped like one ops-config.sh writes, decoded from JSON as Open
--      Cloud stores it: overrides, minContentVersion, unfreeze tickets; it ignores unknown flags
--      and refuses a value that is not a table.
--   3. A real DataStore round trip on a scratch store (SmokeConfig_v1, a random key, removed
--      after): GetAsync gives back a table the parser reads the same way; a missing key reads as
--      nil (the "absent" outcome).
--   4. The fail-safe: a read error keeps the last good config; a damaged field keeps its previous
--      value; a missing entry gives the defaults.
--   5. Self-retire timing with explicit times: warn for 120 s, kick once, cancel on lowering.
--   6. Unfreeze through ProfileStore's Mock store (never Profiles_v1): a large gap freezes, the
--      unfreeze ticket clears frozenReason in the data and the last good copy, once per ticket.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local DataStoreService = game:GetService("DataStoreService")
local HttpService = game:GetService("HttpService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local Workspace = game:GetService("Workspace")

local BOOT_WAIT_SECONDS = 5
local LOAD_WAIT_SECONDS = 20
local T0 = 1800000000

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

local config = load(shared, { "liveconfig", "config" })
local stateMod = load(shared, { "liveconfig", "state" })
local retireMod = load(shared, { "liveconfig", "retire" })
local contract = load(shared, { "liveconfig", "contract" })
local generated = load(shared, { "content", "generated" })
local version = load(shared, { "version" })
local schema = load(shared, { "profile", "schema" })
local session = load(shared, { "profile", "session" })
local ids = load(shared, { "ids" })
local ledger = load(packages, { "ledger", "src" })

-- A clock the checks move by hand.
local function fakeClock(t: number)
	local clock = { t = t }
	function clock.now(_self)
		return clock.t
	end
	return clock
end

-- 1. Boot and the Flags service.
section("boot and flags service", function()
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
	local Flags = load(serverTs, { "services", "Flags" })
	if not (Flags and generated and version) then
		return
	end
	-- Until the first read is applied the values below are the built-in defaults and would pass
	-- without proving anything, so wait for the real read first.
	check(
		waitFor(LOAD_WAIT_SECONDS, function()
			return Flags.loaded() == true
		end),
		"the first Config_v1 read is applied within " .. LOAD_WAIT_SECONDS .. " s"
	)
	check(type(Flags.flag("debug.grant")) == "boolean", "flag(debug.grant) answers with a boolean")
	local live = Flags.liveConfig()
	check(type(live) == "table" and type(live.minContentVersion) == "number", "the live config is readable")
	print("info: live config rev " .. tostring(live.rev) .. ", minContentVersion " .. tostring(live.minContentVersion))
	check(
		live.minContentVersion <= version.CONTENT_VERSION,
		"TEST's minContentVersion is not above this build's CONTENT_VERSION"
	)
	check(Flags.refusesJoins() == false, "this server is not retiring")
	check(Workspace:GetAttribute(contract.ATTR_RETIRE_AT) == nil, "no retire countdown is shown")
end)

-- 2. Parse a value as ops-config.sh writes it, decoded from JSON.
section("parse", function()
	if not config then
		return
	end
	local json = [[{"flags":{"debug.grant":false,"future.flag":true},"minContentVersion":0,]]
		.. [["unfreeze":[{"userId":42,"ticket":1796660199}],"rev":5,"updatedAt":"2026-12-07T00:00:00.000Z"}]]
	local parsed = config.parseLiveConfig(HttpService:JSONDecode(json))
	check(parsed ~= nil, "a decoded value parses")
	if parsed then
		check(parsed.config.flags["debug.grant"] == false, "the override is read")
		check(parsed.config.unfreeze[42] == 1796660199, "the unfreeze ticket is read")
		check(parsed.config.rev == 5, "rev is read")
		check(#parsed.warnings == 1, "the unknown flag is ignored with one warning")
		check(config.flagValue(parsed.config, "debug.grant") == false, "flagValue uses the override")
	end
	check(config.parseLiveConfig("garbage") == nil, "a value that is not a table is refused")
end)

-- 3. DataStore round trip on a scratch store.
section("datastore round trip", function()
	if not config then
		return
	end
	local store = DataStoreService:GetDataStore("SmokeConfig_v1")
	local key = "flags_" .. HttpService:GenerateGUID(false)
	local value = { flags = { ["debug.resetme"] = false }, minContentVersion = 0, unfreeze = {}, rev = 1 }
	local setOk, setErr = pcall(function()
		store:SetAsync(key, value)
	end)
	check(setOk, "SetAsync on the scratch store" .. (if setOk then "" else ": " .. tostring(setErr)))
	local getOk, got = pcall(function()
		return store:GetAsync(key)
	end)
	check(getOk and type(got) == "table", "GetAsync gives back a table")
	if getOk and type(got) == "table" then
		local parsed = config.parseLiveConfig(got)
		check(parsed ~= nil and parsed.config.flags["debug.resetme"] == false, "the stored value parses the same")
	end
	pcall(function()
		store:RemoveAsync(key)
	end)
	local missOk, missing = pcall(function()
		return store:GetAsync(key .. "_absent")
	end)
	check(missOk and missing == nil, "a missing key reads as nil (the absent outcome)")
end)

-- 4. Fail-safe.
section("fail-safe", function()
	if not (stateMod and config and generated) then
		return
	end
	local clock = fakeClock(T0)
	local state = stateMod.LiveConfigState.new(clock)
	state:apply({ kind = "value", raw = { flags = { ["debug.grant"] = false }, minContentVersion = 1 } })
	clock.t += stateMod.REFRESH_SECONDS
	local kept = state:poll(function()
		return { kind = "error", message = "smoke: store down" }
	end)
	check(kept ~= nil and kept.kind == "kept", "a read error keeps the last good config")
	check(config.flagValue(state:config(), "debug.grant") == false, "the override survives the error")
	local damaged = state:apply({ kind = "value", raw = { flags = "broken", minContentVersion = "1" } })
	check(damaged.kind == "applied", "a value with damaged fields applies")
	check(config.flagValue(state:config(), "debug.grant") == false, "a damaged flags field keeps the override")
	check(state:config().minContentVersion == 1, "a damaged minContentVersion keeps the previous value")
	clock.t += stateMod.RETRY_SECONDS
	local absent = state:poll(function()
		return { kind = "absent" }
	end)
	check(absent ~= nil and absent.kind == "applied", "a missing entry applies")
	check(
		config.flagValue(state:config(), "debug.grant") == generated.FLAG_DEFAULTS["debug.grant"],
		"a missing entry gives the defaults"
	)
end)

-- 5. Self-retire timing.
section("self-retire", function()
	if not retireMod then
		return
	end
	local retire = retireMod.RetireTimer.new(1)
	check(retire:onConfig(2, T0) == "started", "a higher minimum starts the warning")
	check(retire:kickAt() == T0 + retireMod.RETIRE_WARN_SECONDS, "the kick is 120 s later")
	check(retire:tick(T0 + 119) == false, "no kick before the warning ends")
	check(retire:tick(T0 + 120) == true, "the kick happens when the warning ends")
	check(retire:tick(T0 + 121) == false, "the kick happens once")
	local undo = retireMod.RetireTimer.new(1)
	undo:onConfig(2, T0)
	check(undo:onConfig(1, T0 + 10) == "cancelled", "lowering the minimum cancels the warning")
end)

-- 6. Unfreeze on a Mock profile.
section("unfreeze", function()
	if not (config and schema and session and ids and ledger) then
		return
	end
	local include = ReplicatedStorage:WaitForChild("rbxts_include", 5)
	local psModule = include
		and include:FindFirstChild("node_modules")
		and include.node_modules:FindFirstChild("@rbxts")
		and include.node_modules["@rbxts"]:FindFirstChild("profile-store")
	local ProfileStore = psModule and load(psModule, { "src" })
	if not ProfileStore then
		return
	end
	-- Only the Mock of a separate store: nothing here reads or writes Profiles_v1.
	local store = ProfileStore.New("SmokeProfiles_v1", schema.newProfile())
	local profile = store.Mock:StartSessionAsync("P_smoke9a_" .. tostring(math.random(1, 1e9)))
	if not profile then
		fail("Mock StartSessionAsync")
		return
	end
	local opened = session.openProfile(profile, 4250, { ids = ids.CountingIds.new("s"), nowUnix = os.time })
	check(opened.ok == true, "a fresh profile opens")
	if opened.ok then
		ledger.mintScrap(profile.Data, "tow_income", 100)
		check(opened.session:check() == "ok", "a ledgered mint passes")
		profile.Data.scrap += 5000000
		check(opened.session:check() == "freeze", "a large gap freezes")
		local live = config.parseLiveConfig({ unfreeze = { { userId = 4250, ticket = T0 } } }).config
		local ticket = config.unfreezeTicketFor(live, 4250, opened.session:frozen(), profile.Data.unfreezeTicket, T0)
		check(ticket == T0, "the live config holds a ticket for the frozen profile")
		check(opened.session:unfreeze(ticket) == true, "unfreeze runs")
		check(profile.Data.frozenReason == nil and opened.session:frozen() == false, "frozenReason is cleared")
		check(opened.session:lastGoodCopy().frozenReason == nil, "the last good copy is unfrozen too")
		check(opened.session:check() == "ok", "the next audit passes")
		check(
			config.unfreezeTicketFor(live, 4250, true, profile.Data.unfreezeTicket, T0) == nil,
			"the same ticket never unfreezes twice"
		)
		check(
			config.unfreezeTicketFor(live, 4250, true, nil, T0 + config.UNFREEZE_TICKET_MAX_AGE_SECONDS + 1) == nil,
			"a ticket past the maximum age is ignored"
		)
	end
	profile:EndSession()
end)

if #failures == 0 then
	print("SMOKE PASS")
end
return #failures == 0
