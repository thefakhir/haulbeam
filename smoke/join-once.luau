-- Join regression smoke for the TEST place. Run with scripts/smoke-test.sh after publish-test.sh.
-- A Luau Execution task has no players, so a stand-in table plays one (fake user ids, TEST only).
--   1. Boot.onPlayer called twice for one player (deferred PlayerAdded after the GetPlayers loop)
--      loads the profile once: no kick, the profile stays loaded, the player keeps one plot.
--   2. A second Profile.load while the first session is open is refused without a kick and
--      without ending the first session.
--   3. Profile.release ends the session without the "opened in another server" kick.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local Players = game:GetService("Players")
local ServerScriptService = game:GetService("ServerScriptService")

local failures = {}
local function check(ok: boolean, message: string)
	if ok then
		print("ok: " .. message)
	else
		table.insert(failures, message)
		print("SMOKE FAIL: " .. message)
	end
end

local services = ServerScriptService:WaitForChild("TS", 5):WaitForChild("services", 5)
local function req(name: string)
	return require(services:WaitForChild(name, 5))
end

local Boot = req("Boot")
local Profile = req("Profile")
local bootOk, bootErr = pcall(Boot.boot)
check(bootOk, "boot() runs without error " .. tostring(bootErr or ""))

local function fakePlayer(userId: number)
	local attrs = {}
	local fake = {
		UserId = userId,
		Name = "SmokeJoin" .. userId,
		DisplayName = "SmokeJoin",
		Parent = Players,
		kicks = {},
		CharacterAdded = { Connect = function() end },
		LoadCharacter = function() end,
		SetAttribute = function(_, key, value)
			attrs[key] = value
		end,
		GetAttribute = function(_, key)
			return attrs[key]
		end,
		IsA = function(_, className)
			return className == "Player"
		end,
	}
	fake.Kick = function(self, message)
		table.insert(self.kicks, message)
		print("info: kick " .. tostring(message))
		self.Parent = nil
	end
	return fake
end

local function waitFor(seconds: number, predicate: () -> boolean): boolean
	local deadline = os.clock() + seconds
	while not predicate() do
		if os.clock() >= deadline then
			return false
		end
		task.wait(0.1)
	end
	return true
end

-- 1. Double join.
local player = fakePlayer(777101)
Boot.onPlayer(player)
Boot.onPlayer(player)
local loaded = waitFor(30, function()
	return player:GetAttribute("ProfileLoaded") == true
end)
task.wait(2)
check(loaded, "a double join loads the profile")
check(#player.kicks == 0, "a double join kicks nobody")
check(Profile.sessionOf(player) ~= nil, "the profile is still open after a double join")
check(player:GetAttribute("Plot") ~= nil, "the player has a plot")

-- 2. A second load while the first is open.
local second = Profile.load(player)
check(second == nil, "a second load in the same server is refused")
check(#player.kicks == 0, "a refused second load kicks nobody")
check(Profile.sessionOf(player) ~= nil, "a refused second load keeps the first session")

-- 3. Release.
player.Parent = Players
Profile.release(player)
task.wait(1)
check(#player.kicks == 0, "releasing the session does not show the other-server kick")
check(Profile.sessionOf(player) == nil, "release ends the session")

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
return false
