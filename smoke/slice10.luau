-- Slice 10 smoke test for the TEST place: "KZ-4 Exchange". Run with scripts/smoke-test.sh after
-- publish-test.sh. A Luau Execution task has no players, so every check requires the modules
-- directly and calls them without a Player:
--   1. The place boots (the server script, or boot() called here) and the Sell, ExchangeView,
--      ExchangeState and ExchangeResult remotes exist.
--   2. The stall is built on the Dock Ring deck: Workspace.KZ4Exchange with the prompt anchor and
--      its ProximityPrompt (no line-of-sight check, on while exchange.enabled is on), the stall and
--      KZ-4, each with a ticker part; after the art is Ready both come from their uploaded meshes.
--   3. The board on the shared clock: this slot's board has the configured number of orders, the
--      same orders when drawn twice, and at least 2 orders fillable from the Dock Ring; so do the
--      next 1,000 slots.
--   4. The rules run in the engine: a fresh profile is locked until 15 minutes of play, a fill
--      burns the bot as exchange_fill and mints exchange_fill Scrap, the third fill of one order
--      is refused, Salvage past the daily cap takes the bot for 0 Scrap, and the ledger audit
--      holds after all of it.
--   5. A real HttpService GUID passes the Sell remote's payload check (bot uids are 36 characters),
--      and an order sale needs the board's slot.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local HttpService = game:GetService("HttpService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local Workspace = game:GetService("Workspace")

local BOOT_WAIT_SECONDS = 5
local ART_WAIT_SECONDS = 90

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

-- 1. Boot and the exchange remotes.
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
	for _, name in { "Sell", "ExchangeView", "ExchangeState", "ExchangeResult" } do
		local r = remotes and remotes:FindFirstChild(name)
		check(r ~= nil and r:IsA("RemoteEvent"), "remote " .. name .. " is a RemoteEvent")
	end
end)

local contract = load(shared, { "exchange", "contract" })
local board = load(shared, { "exchange", "board" })
local service = load(shared, { "exchange", "service" })
local exchangeContent = load(shared, { "content", "generatedExchange" })
local generated = load(shared, { "content", "generated" })
local schema = load(shared, { "profile", "schema" })
local fleet = load(shared, { "fleet", "fleet" })
local ids = load(shared, { "ids" })
local ledger = load(packages, { "ledger", "src" })
local Flags = load(serverTs, { "services", "Flags" })

local function tickerCount(model: Instance): number
	local n = 0
	for _, d in model:GetDescendants() do
		if d:IsA("BasePart") and d:GetAttribute("Ticker") == true then
			n += 1
		end
	end
	return n
end

-- 2. The stall.
section("stall", function()
	if not (contract and Flags) then
		return
	end
	local root = Workspace:FindFirstChild(contract.EXCHANGE_STALL)
	check(root ~= nil and root:IsA("Model"), "Workspace." .. contract.EXCHANGE_STALL .. " exists")
	if not root then
		return
	end
	local anchor = root:FindFirstChild(contract.EXCHANGE_PROMPT_ANCHOR)
	local prompt = anchor and anchor:FindFirstChildOfClass("ProximityPrompt")
	check(prompt ~= nil, "the prompt anchor holds a ProximityPrompt")
	if prompt then
		check(prompt.RequiresLineOfSight == false, "the prompt needs no line of sight")
		check(prompt.Enabled == Flags.flag("exchange.enabled"), "the prompt follows exchange.enabled")
	end
	check(Flags.flag("exchange.enabled") == true, "exchange.enabled is on by default")
	local ready = waitFor(ART_WAIT_SECONDS, function()
		local f = ReplicatedStorage:FindFirstChild("HaulbeamArt")
		return f ~= nil and f:GetAttribute("Ready") == true
	end)
	check(ready, "the art is Ready")
	-- The stall is rebuilt with the meshes right after the art loads.
	waitFor(15, function()
		local s = root:FindFirstChild("Stall")
		return s ~= nil and s:GetAttribute("TemplateSource") == "asset-loader"
	end)
	for _, name in { "Stall", contract.KZ4_MODEL } do
		local m = root:FindFirstChild(name)
		check(m ~= nil and m:IsA("Model"), name .. " is built")
		if m then
			print(string.format("info: %s from %s", name, tostring(m:GetAttribute("TemplateSource"))))
			check(m:GetAttribute("TemplateSource") == "asset-loader", name .. " uses its uploaded mesh")
			check(tickerCount(m) >= 1, name .. " has a ticker part")
			local parts = 0
			for _, d in m:GetDescendants() do
				if d:IsA("BasePart") then
					parts += 1
				end
			end
			check(parts <= 12, name .. " stays within 12 parts")
		end
	end
	check(root:FindFirstChild(contract.EXCHANGE_PROMPT_ANCHOR) == anchor, "the prompt anchor survived the rebuild")
end)

-- 3. The board on the shared clock.
section("board", function()
	if not (board and exchangeContent) then
		return
	end
	local slot = board.slotAt(os.time())
	local a = board.boardFor(slot)
	local b = board.boardFor(slot)
	check(#a == exchangeContent.EXCHANGE.ordersPerSlot, "the board has ordersPerSlot orders")
	local same = true
	for i = 1, #a do
		same = same and a[i].want.id == b[i].want.id
	end
	check(same, "the same slot draws the same board")
	local worst = math.huge
	for s = slot, slot + 999 do
		local fillable = 0
		for _, o in board.boardFor(s) do
			if board.obtainableIn(o.want, "dock_ring") then
				fillable += 1
			end
		end
		worst = math.min(worst, fillable)
	end
	check(worst >= 2, "every board of the next 1,000 slots has 2 orders fillable from the Dock Ring")
	local names = {}
	for _, o in a do
		table.insert(names, o.want.id)
	end
	print("info: this slot's board: " .. table.concat(names, ", "))
end)

-- 4. The rules in the engine.
section("rules", function()
	if not (service and board and schema and fleet and ids and ledger and generated and exchangeContent) then
		return
	end
	local EX = exchangeContent.EXCHANGE
	local t = os.time()
	local ctx = { t = t, enabled = true }
	local caps = { padCount = generated.DOCK.padCount, storageCap = generated.DOCK.storageCap }
	local data = schema.newProfile()
	local counter = ids.CountingIds.new("s")
	local order = board.boardFor(board.slotAt(t))[1]
	-- A model that fills order 1, at Colossal so any minimum size is met.
	local catalog = load(shared, { "collection", "catalog" })
	local collection = load(shared, { "content", "generatedCollection" })
	local modelId
	for _, m in collection.BOT_MODELS do
		if m.rarity == order.want.rarity and (order.want.family == nil or m.family == order.want.family) then
			modelId = m.id
			break
		end
	end
	check(modelId ~= nil and catalog ~= nil, "a model fills order 1 (" .. order.want.id .. ")")
	if not modelId then
		return
	end
	local function addBot(model: string, rarity: string, size: number): string
		local bot = {
			model = model,
			rarity = rarity,
			size = size,
			muts = {},
			variant = "standard",
			bound = false,
			state = "owned",
			origin = "tow",
		}
		local r = fleet.rebootBot(data, bot, counter, caps, 0)
		return r.uid
	end
	local uids = {}
	for _ = 1, 3 do
		table.insert(uids, addBot(modelId, order.want.rarity, 22000))
	end
	local locked = service.fillOrder(data, board.slotAt(t), 0, uids[1], ctx)
	check(locked.ok == false and locked.reason == "locked", "a fresh profile is locked")
	data.playSeconds = EX.unlockPlaySeconds
	local first = service.fillOrder(data, board.slotAt(t), 0, uids[1], ctx)
	local second = service.fillOrder(data, board.slotAt(t), 0, uids[2], ctx)
	local third = service.fillOrder(data, board.slotAt(t), 0, uids[3], ctx)
	check(first.ok and second.ok, "two fills of one order are accepted")
	check(third.ok == false and third.reason == "order_cap", "the third fill of one order is refused")
	check((data.ledger.minted.exchange_fill or 0) > 0, "fills mint exchange_fill Scrap")
	check(data.ledger.botsBurnedBy and data.ledger.botsBurnedBy.exchange_fill == 2, "fills burn bots as exchange_fill")
	local paid = 0
	local salvaged = 0
	for _ = 1, 40 do
		local uid = addBot("walker_trekker", "E", 22000)
		local r = service.salvage(data, uid, ctx)
		if r.ok then
			salvaged += 1
			paid += r.receipt.scrap
		end
	end
	check(salvaged == 40, "Salvage takes every bot, past the cap too")
	check(paid == EX.salvageDailyScrapCap, "Salvage pays up to the daily cap and no more")
	local count = 0
	for _ in data.bots do
		count += 1
	end
	local result = ledger.audit(data, count)
	check(
		result.ok,
		string.format("the ledger audit holds (scrap gap %d, bot gap %d)", result.scrapDelta, result.botDelta)
	)
end)

-- 5. A real GUID passes the Sell payload check.
section("guid", function()
	if not contract then
		return
	end
	local guid = HttpService:GenerateGUID(false)
	check(#guid == 36, "GenerateGUID(false) is 36 characters")
	check(contract.isBotUid(guid), "a GUID is a valid bot uid")
	local parsed = contract.parseSell({ "salvage", guid })
	check(parsed ~= nil, "Sell('salvage', <GUID>) parses")
	check(
		contract.parseSell({ "order", guid, 0, board and board.slotAt(os.time()) or 0 }) ~= nil,
		"Sell('order', <GUID>, 0, slot) parses"
	)
	check(contract.parseSell({ "order", guid, 0 }) == nil, "Sell('order', <GUID>, 0) without a slot is refused")
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
