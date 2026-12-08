-- Space suit smoke test for the TEST place. Run with scripts/smoke-test.sh after publish-test.sh.
-- A Luau Execution task has no players, so it dresses stand-in bodies built from
-- HumanoidDescriptions with the same SuitBuilder module the Suit service uses:
--   1. The place boots and the SetSuit remote exists.
--   2. The suit_kit mesh loaded (not the fallback box) with every piece of shared/suit/rig.
--   3. An R15 body, a scaled R15 body (tall, thin, big head) and an R6 body each get every piece.
--      Every suit part is unanchored, Massless, with CanCollide, CanQuery and CanTouch off, and
--      welded to a body part. The body's mass, assembly root, collidable parts and hands are
--      unchanged. The helmet encloses the head. The suit stays inside the per-player budget
--      (parts and lights). The visor faces forward and the pack sits on the back. The body is suit-coloured with no clothes or accessories.
--   4. Taking the suit off removes every suit part and gives back the body's own colours.
-- Prints "SMOKE PASS" or one "SMOKE FAIL: ..." line per failed check, and returns true only when
-- every check passed.

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local Workspace = game:GetService("Workspace")

local BOOT_WAIT_SECONDS = 5
local ART_WAIT_SECONDS = 75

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

-- 1. Boot and the remote.
section("boot", function()
	local booted = function()
		return ReplicatedStorage:FindFirstChild("Remotes") ~= nil
	end
	if not waitFor(BOOT_WAIT_SECONDS, booted) then
		print("info: no server boot seen; requiring the Boot module directly")
		local Boot = load(serverTs, { "services", "Boot" })
		if Boot then
			local ok, err = pcall(Boot.boot)
			check(ok, "boot() runs without error" .. (if ok then "" else ": " .. tostring(err)))
		end
	end
	local remote = ReplicatedStorage:FindFirstChild("Remotes") and ReplicatedStorage.Remotes:FindFirstChild("SetSuit")
	check(remote ~= nil and remote:IsA("RemoteEvent"), "remote SetSuit is a RemoteEvent")
end)

local rig = load(shared, { "suit", "rig" })
local builder = load(serverTs, { "services", "SuitBuilder" })
if not rig or not builder then
	print("SMOKE FAIL: suit modules did not load")
	return false
end

local template: Model? = nil

-- 2. The mesh.
section("suit mesh", function()
	local ready = waitFor(ART_WAIT_SECONDS, function()
		local f = ReplicatedStorage:FindFirstChild("HaulbeamArt")
		return f ~= nil and f:GetAttribute("Ready") == true
	end)
	check(ready, "the art folder is Ready")
	local t = ReplicatedStorage.HaulbeamArt:FindFirstChild("suit_kit")
	check(
		t ~= nil and t:GetAttribute("Fallback") == false,
		"suit_kit loaded its mesh (reason: " .. tostring(t and t:GetAttribute("FallbackReason")) .. ")"
	)
	if t and t:GetAttribute("Fallback") == false then
		template = t
		for _, piece in rig.SUIT_PIECES do
			local p = t:FindFirstChild(piece.name)
			check(p ~= nil and p:IsA("MeshPart"), "suit_kit has the MeshPart " .. piece.name)
		end
	end
end)

local SUIT_COLOR = Color3.fromHex(rig.SUIT_BODY_HEX)
local function sameColor(a: Color3, b: Color3): boolean
	return math.abs(a.R - b.R) < 0.01 and math.abs(a.G - b.G) < 0.01 and math.abs(a.B - b.B) < 0.01
end

local function collidable(character: Model): { [BasePart]: boolean }
	local out = {}
	for _, d in character:GetDescendants() do
		if d:IsA("BasePart") and d.CanCollide then
			out[d] = true
		end
	end
	return out
end

-- The mass that moves the body: every part that is not Massless. (The stand-in's root is anchored
-- so it does not fall, which makes AssemblyMass infinite, so the parts are summed instead.)
local function bodyMass(character: Model): number
	local total = 0
	for _, d in character:GetDescendants() do
		if d:IsA("BasePart") and not d.Massless then
			total += d:GetMass()
		end
	end
	return total
end

local function inside(part: BasePart, point: Vector3): boolean
	local p = part.CFrame:PointToObjectSpace(point)
	local h = part.Size / 2
	return math.abs(p.X) <= h.X and math.abs(p.Y) <= h.Y and math.abs(p.Z) <= h.Z
end

local function dress(label: string, description: HumanoidDescription, rigType: Enum.HumanoidRigType, at: Vector3)
	local character = Players:CreateHumanoidModelFromDescription(description, rigType)
	character.Name = "SuitSmoke_" .. label
	character:PivotTo(CFrame.new(at))
	local root = character:FindFirstChild("HumanoidRootPart") :: BasePart
	root.Anchored = true
	character.Parent = Workspace
	local humanoid = character:FindFirstChildOfClass("Humanoid") :: Humanoid
	local own = builder.ownDescription(character)
	local massBefore = bodyMass(character)
	local rootBefore = root.AssemblyRootPart
	local collideBefore = collidable(character)
	local handName = if rigType == Enum.HumanoidRigType.R15 then "RightHand" else "Right Arm"
	local handBefore = character:FindFirstChild(handName)
	local torsoBefore = character:FindFirstChildOfClass("BodyColors")
		and character:FindFirstChildOfClass("BodyColors").TorsoColor3

	local pieces = builder.wearSuit(character, own, template)
	local suit = character:FindFirstChild(rig.SUIT_MODEL_NAME)
	check(pieces == #rig.SUIT_PIECES, label .. ": every piece built (" .. tostring(pieces) .. ")")
	check(suit ~= nil, label .. ": the suit model is on the character")
	local parts, lights, flagsOk, weldsOk = 0, 0, true, true
	for _, d in (suit and suit:GetDescendants() or {}) do
		if d:IsA("BasePart") then
			parts += 1
			if d.Anchored or d.CanCollide or d.CanQuery or d.CanTouch or not d.Massless then
				flagsOk = false
				print("info: bad flags on " .. d.Name)
			end
			local weld = d:FindFirstChildOfClass("Weld")
			if not weld or weld.Part1 ~= d or not weld.Part0 or not weld.Part0:IsDescendantOf(character) then
				weldsOk = false
			end
		elseif d:IsA("Light") then
			lights += 1
		end
	end
	check(flagsOk, label .. ": suit parts are unanchored, Massless, no collide, query or touch")
	check(weldsOk, label .. ": every suit part is welded to a body part")
	check(
		parts <= rig.SUIT_BUDGET.parts and lights <= rig.SUIT_BUDGET.lights,
		label .. ": within budget (" .. parts .. " parts, " .. lights .. " lights)"
	)
	check(
		math.abs(bodyMass(character) - massBefore) < 1e-3,
		label .. ": body mass unchanged (" .. massBefore .. " -> " .. bodyMass(character) .. ")"
	)
	check(root.AssemblyRootPart == rootBefore, label .. ": assembly root unchanged")
	local collideAfter = collidable(character)
	local sameCollide = true
	for p in collideBefore do
		if not collideAfter[p] then
			sameCollide = false
		end
	end
	for p in collideAfter do
		if not collideBefore[p] then
			sameCollide = false
		end
	end
	check(sameCollide, label .. ": the same body parts collide")
	check(
		character:FindFirstChild(handName) == handBefore,
		label .. ": the hand is the same part (the emitter stays welded)"
	)
	local helmet = suit and suit:FindFirstChild("secondary_helmet")
	local head = character:FindFirstChild("Head") :: BasePart
	check(helmet ~= nil and inside(helmet, head.Position), label .. ": the helmet encloses the head")
	-- The visor faces forward: in front of the head (the head's -Z), not behind it.
	local visor = suit and suit:FindFirstChild("glass_visor")
	check(
		visor ~= nil and head.CFrame:PointToObjectSpace(visor.Position).Z < -head.Size.Z * 0.3,
		label .. ": the visor is in front of the face"
	)
	local pack = suit and suit:FindFirstChild("secondary_pack")
	local torso = (character:FindFirstChild("UpperTorso") or character:FindFirstChild("Torso")) :: BasePart
	check(pack ~= nil and torso.CFrame:PointToObjectSpace(pack.Position).Z > 0, label .. ": the pack is on the back")
	local colors = character:FindFirstChildOfClass("BodyColors")
	check(
		colors ~= nil and sameColor(colors.TorsoColor3, SUIT_COLOR) and sameColor(colors.LeftLegColor3, SUIT_COLOR),
		label .. ": the body is suit-coloured"
	)
	check(
		character:FindFirstChildOfClass("Shirt") == nil
			and character:FindFirstChildOfClass("Pants") == nil
			and #humanoid:GetAccessories() == 0,
		label .. ": no clothes or accessories under the suit"
	)

	builder.takeOffSuit(character, own)
	check(character:FindFirstChild(rig.SUIT_MODEL_NAME) == nil, label .. ": taking it off removes every suit part")
	local after = character:FindFirstChildOfClass("BodyColors")
	check(
		torsoBefore == nil or (after ~= nil and sameColor(after.TorsoColor3, torsoBefore)),
		label .. ": the body's own colours come back"
	)
	character:Destroy()
end

-- 3 and 4. Three bodies.
section("R15 body", function()
	assert(template, "no suit mesh to fit")
	local d = Instance.new("HumanoidDescription")
	d.TorsoColor = Color3.fromRGB(200, 40, 40)
	dress("R15", d, Enum.HumanoidRigType.R15, Vector3.new(0, 400, 0))
end)
section("scaled R15 body", function()
	assert(template, "no suit mesh to fit")
	local d = Instance.new("HumanoidDescription")
	d.HeightScale = 1.05
	d.WidthScale = 0.75
	d.DepthScale = 0.8
	d.HeadScale = 1.2
	d.ProportionScale = 1
	d.BodyTypeScale = 0.6
	dress("R15scaled", d, Enum.HumanoidRigType.R15, Vector3.new(20, 400, 0))
end)
section("R6 body", function()
	assert(template, "no suit mesh to fit")
	dress("R6", Instance.new("HumanoidDescription"), Enum.HumanoidRigType.R6, Vector3.new(40, 400, 0))
end)

if #failures == 0 then
	print("SMOKE PASS")
	return true
end
return false
