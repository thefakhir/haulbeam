-- Slice 16b smoke test for the TEST place: "Beat my time" links. Run with scripts/smoke-test.sh
-- after publish-test.sh. A Luau Execution task has no players, so the checks require the modules
-- directly and use plain tables where a Player would go (with Parent unset where the server
-- would write player attributes):
--   1. The place boots and the DailyShare and DailyEvent remotes exist.
--   2. PolicyGate's contentSharing fails closed with PolicyService stubbed: a stub that throws
--      ends in "failed" and denies; a stub that says yes allows; a player the gate has never
--      seen is denied. Share.allowedFor needs the gate and daily.enabled (whatever the flag is
--      on TEST now, the answer must match it).
--   3. Share requests: a player the gate denies is refused; with the gate allowing and the flag
--      on, a player with no share offer (no finish) is refused (no_offer), and one whose offer is
--      from another date too (stale); with today's offer and no time, "time" is refused (no_time)
--      and "today" opens the share sheet (a recorder stands in for SocialService, so no sheet
--      opens) with launch data {"d":"<today>"} and a link that ends by the rollover. With the
--      flag off, requests are refused.
--   4. Share joins (the launch data reader is stubbed): today's link with a time is a "time"
--      join, and its entry decision is "enter" for a player the gate allows while daily.enabled
--      is on ("daily_off" while it is off), "policy" for one the gate denies. An older link is a
--      "stale" join and stays in the normal flow (decision "stale"); a future-dated link is not a
--      share join but is still told ("wrong_date"); a photo-stage link and junk are neither.
--      The run entry itself needs a real player: it is on the play-test checklist.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local BOOT_WAIT_SECONDS = 5
-- The live config (Config_v1) is read after boot; until it answers, flags are the content defaults.
local CONFIG_WAIT_SECONDS = 15
-- PolicyGate's retry delays are 1, 2 and 4 s: a throwing stub fails after about 7 s.
local POLICY_FAIL_WAIT_SECONDS = 12
local PROMPT_WAIT_SECONDS = 3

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

-- 1. Boot and the remotes.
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
	for _, name in { "DailyShare", "DailyEvent" } do
		local r = remotes and remotes:FindFirstChild(name)
		check(r ~= nil and r:IsA("RemoteEvent"), "remote " .. name .. " is a RemoteEvent")
	end
end)

local gate = load(shared, { "policy", "gate" })
local share = load(shared, { "daily", "share" })
local date = load(shared, { "daily", "date" })
local PolicyGate = load(serverTs, { "services", "PolicyGate" })
local Flags = load(serverTs, { "services", "Flags" })
local Share = load(serverTs, { "services", "Share" })
-- Read the flag only once the live config has answered, or the checks below would compare the
-- content default with a flag that a TEST override turns on a moment later.
local configLoaded = Flags ~= nil and waitFor(CONFIG_WAIT_SECONDS, function()
	return Flags.loaded()
end)
print("info: live config " .. (if configLoaded then "loaded" else "not loaded; flags are the content defaults"))
local dailyOn = Flags ~= nil and Flags.flag("daily.enabled") == true
print("info: daily.enabled is " .. tostring(dailyOn) .. " on this server")
local today = date and date.utcDateKey(os.time()) or ""

-- Players for the checks: one the gate allows, one it denies.
local allowed = { Parent = Players, UserId = -1601, Name = "SmokeShareAllowed" }
local denied = { Parent = Players, UserId = -1602, Name = "SmokeShareDenied" }

-- 2. contentSharing fails closed.
section("policy gate", function()
	if not (gate and PolicyGate and Share) then
		return
	end
	check(not gate.allows(gate.PENDING, "contentSharing"), "a pending fetch denies contentSharing")
	local unseen = { Parent = Players, UserId = -1600, Name = "SmokeUnseen" }
	check(not PolicyGate.can(unseen, "contentSharing"), "a player the gate never saw is denied")
	check(not Share.allowedFor(unseen), "and may not share")

	PolicyGate.setFetchForTests(function()
		error("stubbed PolicyService failure")
	end)
	PolicyGate.watch(denied)
	check(not PolicyGate.can(denied, "contentSharing"), "denied while the stubbed fetch is retrying")
	local settled = waitFor(POLICY_FAIL_WAIT_SECONDS, function()
		local s = PolicyGate.stateOf(denied)
		return s ~= nil and s.kind == "failed"
	end)
	check(settled, "the throwing stub ends in failed after its retries")
	check(not PolicyGate.can(denied, "contentSharing"), "denied after the stubbed fetch failed")
	check(not Share.allowedFor(denied), "a failed gate may not share")

	PolicyGate.setFetchForTests(function()
		return { IsContentSharingAllowed = true, IsEndlessContentLoadAllowed = false }
	end)
	PolicyGate.watch(allowed)
	waitFor(2, function()
		return PolicyGate.can(allowed, "contentSharing")
	end)
	check(PolicyGate.can(allowed, "contentSharing"), "a stub that says yes allows contentSharing")
	check(not PolicyGate.can(allowed, "endlessFeed"), "and only contentSharing")
	check(Share.allowedFor(allowed) == dailyOn, "sharing follows daily.enabled once the gate allows it")
end)

-- 3. Share requests, with the share sheet recorded instead of opened.
section("share requests", function()
	if not (Share and share) then
		return
	end
	local calls = {}
	Share.setPromptForTests(function(player, options)
		table.insert(calls, { player = player, options = options })
		return Enum.PromptLinkSharingResult.Success
	end)
	check(Share.share(denied, "today") == "not_allowed", "a denied player is refused")
	if not dailyOn then
		check(Share.share(allowed, "today") == "not_allowed", "with daily.enabled off, sharing is refused")
		task.wait(0.5)
		check(#calls == 0, "no share sheet was asked for")
		return
	end
	check(Share.share(allowed, "today") == "no_offer", "with no finish to share, a request is refused")
	Share.setOffer(allowed, { date = "20000101" })
	check(Share.share(allowed, "today") == "stale", "an offer from another date is refused")
	Share.setOffer(allowed, { date = today })
	check(Share.share(allowed, "time") == "no_time", "Beat my time with no time in the offer is refused")
	check(Share.share(allowed, "today") == nil, "an allowed player's request with today's offer goes through")
	waitFor(PROMPT_WAIT_SECONDS, function()
		return #calls > 0
	end)
	check(#calls == 1, "the share sheet was asked for once")
	local o = calls[1] and calls[1].options
	if o then
		check(o.LaunchData == '{"d":"' .. today .. '"}', "launch data is today's date only: " .. tostring(o.LaunchData))
		check(
			type(o.ExpirationSeconds) == "number" and o.ExpirationSeconds >= 3600 and o.ExpirationSeconds <= 86400,
			"the link lives between an hour and a day"
		)
		check(o.PreviewTitle == "Today's Daily Derelict", "the preview names today's Derelict")
	end
end)

-- 4. Share joins.
section("share joins", function()
	if not (Share and share and date) then
		return
	end
	local function join(userId: number, data: any)
		-- Parent unset: the server keeps the arrival but writes no attributes to a plain table.
		local p = { Parent = nil, UserId = userId, Name = "SmokeJoin" .. tostring(-userId) }
		Share.setJoinDataForTests(function()
			return data
		end)
		return p, Share.readJoin(p)
	end

	local p1, a1 = join(-1611, { d = today, t = 185000 })
	check(a1 ~= nil and a1.source == "time" and a1.timeMs == 185000, "today's link with a time is a 'time' join")
	-- p1 is a plain table the gate has never seen: the policy answer is pending, so it is refused.
	local d1 = Share.entryDecision(p1)
	if dailyOn then
		check(d1 == "policy", "a join with no policy answer does not enter: " .. tostring(d1))
	else
		check(d1 == "daily_off", "with daily.enabled off, a share join stays in the normal flow: " .. tostring(d1))
	end
	-- The gate's stubbed players from section 2, joining with today's link.
	Share.setJoinDataForTests(function()
		return { d = today }
	end)
	Share.readJoin(allowed)
	Share.readJoin(denied)
	local dAllowed = Share.entryDecision(allowed)
	local dDenied = Share.entryDecision(denied)
	if dailyOn then
		check(
			dAllowed == "enter",
			"today's link goes straight into the run for an allowed player: " .. tostring(dAllowed)
		)
		check(dDenied == "policy", "the policy gate keeps a denied player in the normal flow: " .. tostring(dDenied))
	else
		check(
			dAllowed == "daily_off",
			"with daily.enabled off, today's link stays in the normal flow: " .. tostring(dAllowed)
		)
		check(dDenied == "daily_off", "with daily.enabled off, the flag is told first: " .. tostring(dDenied))
	end
	check(share.shareJoinText(dDenied) ~= nil, "a refused join has a toast line")

	local yesterday = date.dateKeyOfDay(date.dayOfDateKey(today) - 1)
	local tomorrow = date.dateKeyOfDay(date.dayOfDateKey(today) + 1)
	local p2, a2 = join(-1612, { d = yesterday, t = 185000 })
	check(a2 ~= nil and a2.source == "stale" and a2.timeMs == nil, "yesterday's link is a stale join without the time")
	check(Share.entryDecision(p2) == "stale", "yesterday's link stays in the normal flow")
	local p3, a3 = join(-1613, { d = tomorrow })
	check(a3 == nil, "a future-dated link is not a share join")
	check(Share.entryDecision(p3) == "wrong_date", "a future-dated link is told it is not for today")
	local p4, a4 = join(-1614, { photo = 1 })
	check(a4 == nil, "the photo-stage launch data is not a share join")
	check(Share.entryDecision(p4) == nil, "the photo-stage launch data has no entry decision")
	local _, a5 = join(-1615, nil)
	check(a5 == nil, "no launch data is not a share join")
	local _, a6 = join(-1616, { d = today, t = "fast" })
	check(a6 == nil, "a link with a junk time is not a share join")
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
