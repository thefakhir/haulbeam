-- Slice 7 smoke test for the TEST place: "Registry". Run with scripts/smoke-test.sh after
-- publish-test.sh. A Luau Execution task has no players, so every check requires the modules
-- directly and calls them without a Player:
--   1. The place boots and the EquipCosmetic, RegistryOpened and RegistryReward remotes exist.
--   2. Registry content: 5 family pages of 5 models, a models-only denominator of 25, one beam
--      colour per page and one banner.
--   3. The Registry rules run in the engine (bit32 masks included): 3 of a family earn nothing and
--      4 earn its beam colour; 18 models earn no banner and 19 do; every size and variant bit
--      grants nothing more; firstOfModel only on the first sighting; the attribute encoding
--      round-trips; a reveal payload with firstOfModel = true passes the client guard.
--   4. The Registry terminal stands on the dock across the spawn from the Capacitor Rig, faces
--      the spawn, has its prompt (key R, not the beam's E or the Capacitor's F) on a hitbox in the
--      art hitbox group, and after the art is Ready it is the uploaded dock_registry_console mesh
--      within 12 objects.
--   5. Banners: eight full 12-pad docks with a Registry banner on every plot stay within the
--      server part budget; each banner adds exactly one part, carries the tag the client's Lite
--      mode uses and a scrolling chevron strip, and is removed again cleanly.
--   6. The portrait building blocks work in the engine: a bot's loaded mesh clones into a
--      ViewportFrame and the shared preview fit (view.previewCamera) aims a camera at it. This
--      rebuilds the portrait inline; it does not run the client's registry/viewports.ts, which
--      stays on the play-test list.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.
--
-- Not covered here (needs a real Player; see the Studio play test): attach and backfill on join,
-- the NEW badge on a real dock, the unlock toast, the equip remote end to end, the client panel
-- and its portraits (registry/viewports.ts), the beam colour on the local beam, and the Lite form
-- on the client.

local CollectionService = game:GetService("CollectionService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local Workspace = game:GetService("Workspace")

local BOOT_WAIT_SECONDS = 5
local ART_WAIT_SECONDS = 90
local MAX_OBJECTS = 12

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

-- 1. Boot and the Registry remotes.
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
	for _, name in { "EquipCosmetic", "RegistryOpened", "RegistryReward", "BotReveal" } do
		local r = remotes and remotes:FindFirstChild(name)
		check(r ~= nil and r:IsA("RemoteEvent"), "remote " .. name .. " is a RemoteEvent")
	end
end)

local registryContent = load(shared, { "content", "generatedRegistry" })
local collection = load(shared, { "content", "generatedCollection" })
local generated = load(shared, { "content", "generated" })
local book = load(shared, { "registry", "book" })
local view = load(shared, { "registry", "view" })
local contract = load(shared, { "registry", "contract" })
local reveal = load(shared, { "collection", "reveal" })
local fleet = load(shared, { "fleet", "fleet" })
local upgrades = load(shared, { "training", "upgrades" })
-- DockBanner, not Registry: Registry imports the profile service, which a smoke must not load.
local DockBanner = load(serverTs, { "services", "DockBanner" })
local Docks = load(serverTs, { "services", "Docks" })

-- 2. Registry content.
section("registry content", function()
	if not (registryContent and collection) then
		return
	end
	local pages = registryContent.REGISTRY_PAGES
	check(#pages == 5, "5 rewarded pages")
	local total = 0
	for _, page in pages do
		check(#page.models == 5, "page " .. page.family .. " has 5 models")
		total += #page.models
	end
	check(total == 25 and registryContent.REGISTRY.denominator == 25, "the models-only denominator is 25")
	local beams, banners = 0, 0
	for _, c in registryContent.COSMETICS do
		if c.slot == "beam" then
			beams += 1
		elseif c.slot == "banner" then
			banners += 1
		end
	end
	check(beams == 5 and banners == 1, "one beam colour per page and one banner")
	check(#registryContent.STRETCH_PAGES == 2, "two stretch pages (sizes, variants)")
end)

-- 3. The Registry rules in the engine.
section("registry rules", function()
	if not (book and registryContent and collection and reveal) then
		return
	end
	local pages = registryContent.REGISTRY_PAGES
	local function bookWith(models: { string })
		local b = {}
		for _, m in models do
			book.recordSeen(b, { model = m, size = 10000, variant = "standard" })
		end
		return b
	end
	local function firstN(page: number, n: number): { string }
		local out = {}
		for i = 1, n do
			table.insert(out, pages[page].models[i])
		end
		return out
	end
	check(#book.earnedCosmetics(bookWith(firstN(1, 3))) == 0, "3 of a family earn nothing")
	local four = book.earnedCosmetics(bookWith(firstN(1, 4)))
	check(#four == 1 and four[1] == "beam_" .. pages[1].family, "4 of a family earn its beam colour")
	local eighteen = {}
	for p = 1, 4 do
		for _, m in firstN(p, 4) do
			table.insert(eighteen, m)
		end
	end
	for _, m in firstN(5, 2) do
		table.insert(eighteen, m)
	end
	check(#eighteen == 18, "18 models picked")
	check(book.progressOf(bookWith(eighteen)).bannerEarned == false, "18 models earn no banner")
	table.insert(eighteen, pages[5].models[3])
	check(book.progressOf(bookWith(eighteen)).bannerEarned == true, "19 models earn the banner")

	local full = {}
	for _, s in collection.SIZES do
		for _, v in collection.VARIANTS do
			book.recordSeen(full, { model = pages[1].models[1], size = s.multiplierBp, variant = v.id })
		end
	end
	local entry = full[pages[1].models[1]]
	check(entry.sizes == 2 ^ #collection.SIZES - 1, "every size bit is set (bit32 in the engine)")
	check(entry.variants == 2 ^ #collection.VARIANTS - 1, "every variant bit is set")
	check(#book.earnedCosmetics(full) == 0, "every size and variant of one model grants nothing")

	local b = {}
	local first = book.recordSeen(b, { model = "walker_hopper", size = 6000, variant = "chrome" })
	local second = book.recordSeen(b, { model = "walker_hopper", size = 8000, variant = "chrome" })
	check(first.firstOfModel == true and second.firstOfModel == false, "firstOfModel only on the first sighting")
	local back = book.decodeBook(book.encodeBook(b))
	check(back.walker_hopper ~= nil and back.walker_hopper.sizes == b.walker_hopper.sizes, "the encoding round-trips")

	local payload = reveal.buildRevealPayload({
		id = "w1",
		roll = { model = "walker_hopper", rarity = "U", size = "tiny", variant = "chrome" },
		rateBp = 10000,
		firstOfModel = true,
	})
	local parsed = reveal.parseRevealPayload(payload)
	check(parsed ~= nil and parsed.firstOfModel == true, "a reveal with firstOfModel = true passes the client guard")
	check(reveal.revealCardView(parsed).isNew == true, "the reveal card view marks it NEW")
end)

-- 4. The Registry terminal.
section("registry terminal", function()
	if not contract then
		return
	end
	local terminal = Workspace:FindFirstChild(contract.REGISTRY_TERMINAL)
	check(terminal ~= nil and terminal:IsA("Model"), "Workspace.RegistryTerminal exists")
	if not terminal then
		return
	end
	local function checkPrompt(t: Instance)
		local hitbox = t:FindFirstChild("Hitbox")
		check(hitbox ~= nil and hitbox:IsA("BasePart") and hitbox.CanCollide, "the terminal has a collidable hitbox")
		if hitbox then
			check(hitbox.CollisionGroup == "HaulbeamArtHitboxes", "the hitbox is in the art hitbox group")
		end
		local prompt = hitbox and hitbox:FindFirstChild(contract.REGISTRY_PROMPT)
		check(prompt ~= nil and prompt:IsA("ProximityPrompt"), "the terminal has its ProximityPrompt")
		if prompt then
			check(prompt.KeyboardKeyCode == Enum.KeyCode.R, "the prompt key is R")
			check(prompt.HoldDuration == 0 and prompt.MaxActivationDistance >= 8, "the prompt is a tap within reach")
		end
	end
	checkPrompt(terminal)
	local pivot = terminal:GetPivot()
	check(
		(pivot.Position - Vector3.new(-18, 0, -16)).Magnitude < 1,
		"the terminal stands across the spawn from the rig"
	)
	local toSpawn = (Vector3.new(0, 0, -10) - pivot.Position) * Vector3.new(1, 0, 1)
	check(pivot.LookVector:Dot(toSpawn.Unit) > 0.95, "the terminal's front faces the spawn")

	local ready = waitFor(ART_WAIT_SECONDS, function()
		local f = ReplicatedStorage:FindFirstChild("HaulbeamArt")
		return f ~= nil and f:GetAttribute("Ready") == true
	end)
	check(ready, "the art is Ready")
	-- Found by name: this script's own copy of AssetLoader has no module state.
	local artFolder = ReplicatedStorage:FindFirstChild("HaulbeamArt")
	local template = artFolder and artFolder:FindFirstChild("dock_registry_console")
	check(
		template ~= nil and template:GetAttribute("Fallback") == false,
		"dock_registry_console loaded from its uploaded mesh (pending moderation shows as a fallback)"
	)
	waitFor(10, function()
		local t = Workspace:FindFirstChild(contract.REGISTRY_TERMINAL)
		return t ~= nil and t:GetAttribute("TemplateSource") == "asset-loader"
	end)
	local rebuilt = Workspace:FindFirstChild(contract.REGISTRY_TERMINAL)
	check(
		rebuilt ~= nil and rebuilt:GetAttribute("TemplateSource") == "asset-loader",
		"the terminal was rebuilt from the art"
	)
	if rebuilt then
		local objects = 0
		for _, d in rebuilt:GetDescendants() do
			if d:IsA("BasePart") and d.Name ~= "Hitbox" then
				objects += 1
			end
		end
		print(string.format("info: the terminal has %d objects", objects))
		check(objects >= 1 and objects <= MAX_OBJECTS, "the terminal has 1 to 12 objects")
		checkPrompt(rebuilt)
	end
end)

-- 5. Banners on eight full docks within the part budget.
section("dock banners", function()
	if not (Docks and DockBanner and generated and fleet and upgrades and collection and contract) then
		return
	end
	local dock = generated.DOCK
	local maxPads = upgrades.maxPadCount(dock)
	-- The baseline is the plots' own parts with no bots and no banners (a smoke run has no players,
	-- so clearing every plot first is safe), taken before anything is rendered.
	for i = 0, dock.plotCount - 1 do
		Docks.clearPlot(i)
	end
	local baseline = Docks.dockPartCount()
	for i = 0, dock.plotCount - 1 do
		Docks.setPadCount(i, maxPads)
		local bots = {}
		for pad = 0, maxPads - 1 do
			table.insert(bots, {
				uid = string.format("smoke7-%d-%d", i, pad),
				bot = fleet.placeholderBot(collection.PLACEHOLDER_ROLLS),
				pad = pad,
			})
		end
		Docks.renderBots(i, bots)
	end
	local before = Docks.dockPartCount()
	for i = 0, dock.plotCount - 1 do
		DockBanner.renderBanner(i, "banner_registry", 19, 25)
	end
	local after = Docks.dockPartCount()
	print(string.format("info: 8 full docks with banners use %d parts (budget %d)", after, dock.serverPartBudget))
	check(after - before == dock.plotCount, "each banner adds exactly one part")
	check(after <= dock.serverPartBudget, "8 full 12-pad docks with banners are within the server part budget")
	local tagged = CollectionService:GetTagged(contract.DOCK_BANNER_TAG)
	check(#tagged == dock.plotCount, "every banner carries the Lite tag")
	local strips = true
	for _, b in tagged do
		local strip = b:FindFirstChild("Strip", true)
		if not (strip and strip:IsA("Beam") and strip.TextureSpeed > 0 and strip.Texture ~= "") then
			strips = false
		end
	end
	check(strips, "every banner has a scrolling chevron strip")
	-- The count updates in place.
	DockBanner.renderBanner(0, "banner_registry", 20, 25)
	local plot0 = Docks.plot(0)
	local banner0 = plot0:FindFirstChild(contract.DOCK_BANNER)
	local label = banner0 and banner0:FindFirstChild("Text", true)
	check(label ~= nil and label.Text == "REGISTRY 20/25", "the banner count updates")
	for i = 0, dock.plotCount - 1 do
		DockBanner.renderBanner(i, nil, 0, 25)
		Docks.clearPlot(i)
	end
	check(#CollectionService:GetTagged(contract.DOCK_BANNER_TAG) == 0, "banners are removed cleanly")
	local cleared = Docks.dockPartCount()
	print(string.format("info: dock parts before %d, after clearing %d", baseline, cleared))
	check(cleared == baseline, "the docks are back to their own parts (no banner part left behind)")
end)

-- 6. Portrait building blocks in the engine (an inline rebuild, not the client's viewports.ts).
section("portrait", function()
	if not (view and collection) then
		return
	end
	local art = ReplicatedStorage:FindFirstChild("HaulbeamArt")
	local model = collection.BOT_MODELS[1].id
	local template = art and art:FindFirstChild(model)
	check(
		template ~= nil and template:GetAttribute("Fallback") == false,
		model .. " has a loaded mesh for its portrait"
	)
	if not template then
		return
	end
	local vf = Instance.new("ViewportFrame")
	vf.ImageColor3 = Color3.new(0, 0, 0)
	local clone = template:Clone()
	clone:PivotTo(CFrame.new())
	clone.Parent = vf
	local box, size = clone:GetBoundingBox()
	local half = size / 2
	local cam = view.previewCamera(
		{ x = box.Position.X - half.X, y = box.Position.Y - half.Y, z = box.Position.Z - half.Z },
		{ x = box.Position.X + half.X, y = box.Position.Y + half.Y, z = box.Position.Z + half.Z }
	)
	local camera = Instance.new("Camera")
	camera.FieldOfView = cam.fieldOfView
	camera.CFrame = CFrame.lookAt(
		Vector3.new(cam.position.x, cam.position.y, cam.position.z),
		Vector3.new(cam.target.x, cam.target.y, cam.target.z)
	)
	camera.Parent = vf
	vf.CurrentCamera = camera
	check(vf.CurrentCamera == camera and camera.FieldOfView == 35, "the portrait camera uses the preview fit")
	local toModel = (Vector3.new(cam.target.x, cam.target.y, cam.target.z) - camera.CFrame.Position).Unit
	check(camera.CFrame.LookVector:Dot(toModel) > 0.999, "the camera looks at the model")
	vf:Destroy()
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
print(string.format("SMOKE FAIL: %d check(s) failed", #failures))
return false
