-- Slice 13 smoke test for the TEST place: "Rare-catch feed". Run with scripts/smoke-test.sh after
-- publish-test.sh. A Luau Execution task has no players, so the checks require the modules
-- directly and use plain tables where a Player would go:
--   1. The place boots and the SetFeedOptOut, FeedClick and RareFeedUpdate remotes exist.
--   2. PolicyGate fails closed with PolicyService stubbed: a stub that throws ends in "failed"
--      after 4 tries, a stub that never answers stays "pending", and both deny endlessFeed; a
--      stub that says yes allows it; a player the gate has never seen is denied.
--   3. The feed renders only preset templates: a message from "another server" with extra text
--      shows the template line; this server's own echo is skipped; an unknown model is dropped;
--      a second line from another server within the remote-line interval is dropped; the server
--      keeps at most 5 lines.
--   4. A reboot by a player with no profile goes out anonymous (no name); a Rare reboot does not
--      go in the feed; the rate limit lets one line through per 10 s. The publish is replaced by
--      a recorder here, so nothing reaches the live rarefeed topic.
--   4b. With a stub for saved settings: an opted-in player's line and message carry the name; an
--      opted-out player's do not; saveOptOut saves the choice and sets the FeedOptOut attribute.
-- Messages from the live rarefeed topic are turned off for the whole run (direct receive() calls
-- still work), so a line from a live TEST server cannot break the checks.
--   5. Report only: whether MessagingService answers in this task (a publish and subscribe on a
--      separate smoke topic, so live TEST servers never show a smoke line).
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local MessagingService = game:GetService("MessagingService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local BOOT_WAIT_SECONDS = 5
-- PolicyGate's retry delays are 1, 2 and 4 s: a throwing stub fails after about 7 s.
local POLICY_FAIL_WAIT_SECONDS = 12
local MESSAGING_WAIT_SECONDS = 10
local SMOKE_TOPIC = "rarefeed_smoke"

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

-- 1. Boot and the feed remotes.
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
	for _, name in { "SetFeedOptOut", "FeedClick", "RareFeedUpdate" } do
		local r = remotes and remotes:FindFirstChild(name)
		check(r ~= nil and r:IsA("RemoteEvent"), "remote " .. name .. " is a RemoteEvent")
	end
end)

local gate = load(shared, { "policy", "gate" })
local feed = load(shared, { "feed", "feed" })
local generatedFeed = load(shared, { "content", "generatedFeed" })
local PolicyGate = load(serverTs, { "services", "PolicyGate" })
local RareFeed = load(serverTs, { "services", "RareFeed" })
if RareFeed then
	RareFeed.setLiveMessagesForTests(false)
end

-- 2. PolicyGate fails closed.
section("policy gate", function()
	if not (gate and PolicyGate) then
		return
	end
	-- The pure fetch, with the waits skipped.
	local tries = 0
	local thrown = gate.fetchGateState({
		fetch = function()
			tries += 1
			error("stubbed PolicyService failure")
		end,
		wait = function() end,
		stillWanted = function()
			return true
		end,
	})
	check(thrown.kind == "failed" and tries == 4, "a throwing PolicyService fails after 4 tries")
	check(not gate.allows(thrown, "endlessFeed"), "a failed fetch denies endlessFeed")
	check(not gate.allows(gate.PENDING, "endlessFeed"), "a pending fetch denies endlessFeed")

	-- The server module, with PolicyService stubbed and plain tables for players.
	local unseen = { Parent = Players, UserId = -101, Name = "SmokeUnseen" }
	check(not PolicyGate.can(unseen, "endlessFeed"), "a player the gate never saw is denied")

	PolicyGate.setFetchForTests(function()
		error("stubbed PolicyService failure")
	end)
	local failing = { Parent = Players, UserId = -102, Name = "SmokeFailing" }
	PolicyGate.watch(failing)
	check(not PolicyGate.can(failing, "endlessFeed"), "denied while the stubbed fetch is retrying")
	local settled = waitFor(POLICY_FAIL_WAIT_SECONDS, function()
		local s = PolicyGate.stateOf(failing)
		return s ~= nil and s.kind == "failed"
	end)
	check(settled, "the throwing stub ends in failed after its retries")
	check(not PolicyGate.can(failing, "endlessFeed"), "denied after the stubbed fetch failed")

	PolicyGate.setFetchForTests(function()
		task.wait(3600)
		return { IsEndlessContentLoadAllowed = true }
	end)
	local hanging = { Parent = Players, UserId = -103, Name = "SmokeHanging" }
	PolicyGate.watch(hanging)
	task.wait(1)
	local hangState = PolicyGate.stateOf(hanging)
	check(hangState ~= nil and hangState.kind == "pending", "a fetch that never answers stays pending")
	check(not PolicyGate.can(hanging, "endlessFeed"), "denied while pending")

	PolicyGate.setFetchForTests(function()
		return { IsEndlessContentLoadAllowed = true }
	end)
	local allowed = { Parent = Players, UserId = -104, Name = "SmokeAllowed" }
	PolicyGate.watch(allowed)
	waitFor(2, function()
		return PolicyGate.can(allowed, "endlessFeed")
	end)
	check(PolicyGate.can(allowed, "endlessFeed"), "a stub that says yes allows endlessFeed")
	check(RareFeed == nil or RareFeed.allowedFor(allowed), "the feed is allowed for that player with the flag on")
	check(RareFeed == nil or not RareFeed.allowedFor(failing), "the feed is denied for the failed player")
end)

-- 3. Templates only, own echo skipped, last 5 lines.
section("feed templates", function()
	if not (RareFeed and feed and generatedFeed) then
		return
	end
	local forged = {
		v = 1,
		s = "smoke-other-server",
		t = "named",
		m = "scuttler_pincer",
		z = "huge",
		x = "standard",
		n = "SmokeNova",
		text = "visit example dot com",
	}
	RareFeed.resetLimitsForTests()
	check(RareFeed.receive(forged), "a message from another server is shown")
	local first = RareFeed.lines()[1]
	check(
		first ~= nil and first.text == "SmokeNova rebooted a Huge Pincer!",
		"the line is the preset template: " .. tostring(first and first.text)
	)
	check(first ~= nil and first.rarity == "E", "the line carries the model's tier")
	local own = table.clone(forged)
	own.s = RareFeed.serverId()
	check(not RareFeed.receive(own), "this server's own echo is skipped")
	local unknown = table.clone(forged)
	unknown.m = "not_a_model"
	check(not RareFeed.receive(unknown), "an unknown model is dropped")
	local second = table.clone(forged)
	second.n = "SmokeSecond"
	check(not RareFeed.receive(second), "a second line from another server within the interval is dropped")
	for i = 1, 7 do
		local m = table.clone(forged)
		m.n = "Smoke" .. i
		RareFeed.resetLimitsForTests()
		RareFeed.receive(m)
	end
	check(#RareFeed.lines() == generatedFeed.FEED.shownLines, "the server keeps only the last 5 lines")
	check(RareFeed.lines()[1].text == "Smoke7 rebooted a Huge Pincer!", "the newest line is first")
end)

-- 4. Opt-out and tiers through onReboot (a plain table for the player: no profile here).
section("reboot lines", function()
	if not RareFeed then
		return
	end
	-- Record publishes instead of sending them: live TEST servers must never show a smoke line.
	local published = {}
	RareFeed.setPublishForTests(function(message)
		table.insert(published, message)
	end)
	-- Start with no earlier line in the interval.
	RareFeed.resetLimitsForTests()
	local player = { UserId = -105, DisplayName = "SmokePilot", Name = "SmokePilot" }
	local before = RareFeed.lines()[1]
	RareFeed.onReboot(player, { model = "orbiter_halo", rarity = "R", size = "huge", variant = "chrome" })
	check(RareFeed.lines()[1] == before, "a Rare reboot does not go in the feed")
	RareFeed.onReboot(player, { model = "walker_strider", rarity = "L", size = "colossal", variant = "standard" })
	local line = RareFeed.lines()[1]
	check(
		line ~= nil and line.text == "A pilot rebooted a Colossal Mech Strider!",
		"a player with no profile is shown without a name: " .. tostring(line and line.text)
	)
	check(line ~= nil and string.find(line.text, "SmokePilot", 1, true) == nil, "the name is not in the line")
	RareFeed.onReboot(player, { model = "scuttler_pincer", rarity = "E", size = "huge", variant = "standard" })
	check(RareFeed.lines()[1] == line, "a second line within 10 s is not sent")
	-- The publish runs in its own thread.
	task.wait(0.5)
	check(#published == 1, "exactly one message published for the three reboots (got " .. #published .. ")")
	local sent = published[1]
	check(sent ~= nil and sent.t == "anonymous", "the published message uses the anonymous template")
	check(sent ~= nil and sent.n == nil, "the published message has no name field")
	check(sent ~= nil and sent.s == RareFeed.serverId(), "the published message carries this server's id")
end)

-- 4b. Opt-out through onReboot and saveOptOut, with a stub for the saved settings.
section("opt-out", function()
	if not RareFeed then
		return
	end
	local published = {}
	RareFeed.setPublishForTests(function(message)
		table.insert(published, message)
	end)
	local settings = { feedOptOut = false }
	local attributes = {}
	local player = {
		UserId = -106,
		DisplayName = "SmokeNamed",
		Name = "SmokeNamed",
		SetAttribute = function(_self, key, value)
			attributes[key] = value
		end,
	}
	RareFeed.setSettingsLookupForTests(function(p)
		return if p == player then settings else nil
	end)
	local reboot = { model = "scuttler_pincer", rarity = "E", size = "huge", variant = "standard" }

	RareFeed.resetLimitsForTests()
	RareFeed.onReboot(player, reboot)
	local named = RareFeed.lines()[1]
	check(
		named ~= nil and named.text == "SmokeNamed rebooted a Huge Pincer!",
		"an opted-in player's line carries the name: " .. tostring(named and named.text)
	)
	task.wait(0.5)
	local sentNamed = published[1]
	check(sentNamed ~= nil and sentNamed.t == "named", "an opted-in player's message uses the named template")
	check(sentNamed ~= nil and sentNamed.n == "SmokeNamed", "an opted-in player's message carries the name")

	check(RareFeed.saveOptOut(player, true), "saveOptOut saves when there are settings")
	check(settings.feedOptOut == true, "saveOptOut stores the opt-out in the settings")
	check(attributes.FeedOptOut == true, "saveOptOut sets the FeedOptOut attribute")

	RareFeed.resetLimitsForTests()
	RareFeed.onReboot(player, reboot)
	local hidden = RareFeed.lines()[1]
	check(
		hidden ~= nil and hidden.text == "A pilot rebooted a Huge Pincer!",
		"an opted-out player's line has no name: " .. tostring(hidden and hidden.text)
	)
	task.wait(0.5)
	local sentHidden = published[2]
	check(
		sentHidden ~= nil and sentHidden.t == "anonymous",
		"an opted-out player's message uses the anonymous template"
	)
	check(sentHidden ~= nil and sentHidden.n == nil, "an opted-out player's message has no name field")
	check(#published == 2, "two messages published (got " .. #published .. ")")

	local stranger = { UserId = -107, SetAttribute = function() end }
	check(not RareFeed.saveOptOut(stranger, true), "saveOptOut saves nothing without settings")
end)

-- 5. MessagingService in this task (report only; real servers are checked in the play test).
section("messaging (report only)", function()
	local got = nil
	local okSub, subErr = pcall(function()
		return MessagingService:SubscribeAsync(SMOKE_TOPIC, function(packet)
			got = packet.Data
		end)
	end)
	if not okSub then
		print("info: MessagingService subscribe is not available here: " .. tostring(subErr))
		return
	end
	local okPub, pubErr = pcall(function()
		MessagingService:PublishAsync(SMOKE_TOPIC, { v = 1, smoke = true })
	end)
	if not okPub then
		print("info: MessagingService publish is not available here: " .. tostring(pubErr))
		return
	end
	local arrived = waitFor(MESSAGING_WAIT_SECONDS, function()
		return got ~= nil
	end)
	print("info: MessagingService round trip " .. (if arrived then "arrived" else "did not arrive in 10 s"))
	print(
		"info: the rarefeed subscription is " .. (if RareFeed and RareFeed.isSubscribed() then "live" else "not live")
	)
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
