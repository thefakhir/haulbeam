-- First-upload probe (plan day-1 item 27, load half; art/design/roblox-constraints.md,
-- "Verify on first upload"). Run once on TEST with scripts/smoke-test.sh; it needs no game code.
-- release: optional
-- (A one-time probe, so publish-prod.sh does not require it for a release.)
--
-- It loads one uploaded Model and one uploaded Image and prints what Roblox made of them:
--   1. LoadAssetAsync (AssetService) and LoadAsset (InsertService): hierarchy, class and names.
--   2. Per MeshPart: Size, MeshSize, position against the model pivot, Material, Color,
--      TextureID, and whether MeshId / MeshContent can be read from a script.
--   3. Model extents and pivot, to compare with the .glb bounds (scale: 1 metre = 1 stud?) and
--      the facing (the eyes of scuttler_rustback sit at negative Z in the .glb).
--   4. Vertex colours: whether an EditableMesh can be made from the mesh and has colours.
--   5. CreateSurfaceAppearanceAsync with the uploaded Image as every map.
--   6. GetAssetIdsForPackageAsync on the Model id.
-- Each probe is pcall-wrapped and reported; a failed probe is a finding, not a script error.
-- Prints "SMOKE PASS" once every probe has reported, so smoke-test.sh shows the full log.

local AssetService = game:GetService("AssetService")
local InsertService = game:GetService("InsertService")

local MODEL_ID = 75301147837982 -- scuttler_rustback.glb, uploaded as Model
local IMAGE_ID = 119973603465488 -- a PNG, uploaded as Image

local function fmt(v: any): string
	if typeof(v) == "Vector3" then
		return string.format("(%.3f, %.3f, %.3f)", v.X, v.Y, v.Z)
	elseif typeof(v) == "CFrame" then
		local x, y, z = v:ToOrientation()
		return string.format(
			"pos %s rot (%.1f, %.1f, %.1f) deg",
			fmt(v.Position),
			math.deg(x),
			math.deg(y),
			math.deg(z)
		)
	elseif typeof(v) == "Color3" then
		return "#" .. v:ToHex()
	end
	return tostring(v)
end

local function dump(inst: Instance, depth: number)
	local line = string.rep("  ", depth) .. inst.ClassName .. " '" .. inst.Name .. "'"
	if inst:IsA("BasePart") then
		line ..= " size " .. fmt(inst.Size)
	end
	print("tree: " .. line)
	for _, child in inst:GetChildren() do
		dump(child, depth + 1)
	end
end

local function describeParts(root: Instance)
	local pivot = if root:IsA("Model") then root:GetPivot() else CFrame.new()
	for _, d in root:GetDescendants() do
		if d:IsA("MeshPart") then
			local rel = pivot:PointToObjectSpace(d.Position)
			print(
				string.format(
					"part: %s size %s meshSize %s relPos %s material %s color %s texture '%s' transparency %.2f",
					d.Name,
					fmt(d.Size),
					fmt(d.MeshSize),
					fmt(rel),
					d.Material.Name,
					fmt(d.Color),
					d.TextureID,
					d.Transparency
				)
			)
			local okId, meshId = pcall(function()
				return d.MeshId
			end)
			print("part: " .. d.Name .. " MeshId readable=" .. tostring(okId) .. " value=" .. tostring(meshId))
			local okContent, content = pcall(function()
				return (d :: any).MeshContent
			end)
			print(
				"part: " .. d.Name .. " MeshContent readable=" .. tostring(okContent) .. " value=" .. tostring(content)
			)
			-- Vertex colours: only an EditableMesh exposes them to a script.
			local okEm, em = pcall(function()
				return (AssetService :: any):CreateEditableMeshAsync(Content.fromObject(d))
			end)
			if okEm and em then
				local okC, colors = pcall(function()
					return em:GetColors()
				end)
				local n = if okC and colors then #colors else -1
				local sample = "none"
				if okC and colors and #colors > 0 then
					local okV, c = pcall(function()
						return em:GetColor(colors[1])
					end)
					sample = if okV then fmt(c) else "unreadable"
				end
				print("part: " .. d.Name .. " editableMesh ok colours " .. n .. " first " .. sample)
			else
				print("part: " .. d.Name .. " editableMesh failed: " .. tostring(em))
			end
		end
	end
	if root:IsA("Model") then
		print("model: pivot " .. fmt(root:GetPivot()))
		print("model: extents " .. fmt(root:GetExtentsSize()))
		local cf, size = root:GetBoundingBox()
		print("model: bbox centre " .. fmt(cf.Position) .. " size " .. fmt(size))
	end
end

local function probeLoad(label: string, loader: () -> Instance)
	local t0 = os.clock()
	local ok, result = pcall(loader)
	print(string.format("%s: ok=%s in %.2fs", label, tostring(ok), os.clock() - t0))
	if not ok then
		print(label .. ": error " .. tostring(result))
		return nil
	end
	dump(result, 0)
	describeParts(result)
	-- The inner Model (if any) carries the glTF scene; describe its own pivot too.
	for _, child in result:GetChildren() do
		if child:IsA("Model") then
			print(label .. ": inner model '" .. child.Name .. "' pivot " .. fmt(child:GetPivot()))
			print(label .. ": inner model extents " .. fmt(child:GetExtentsSize()))
		end
	end
	return result
end

print("probe: model " .. MODEL_ID .. ", image " .. IMAGE_ID)

local loaded = probeLoad("AssetService:LoadAssetAsync", function()
	return (AssetService :: any):LoadAssetAsync(MODEL_ID)
end)
probeLoad("InsertService:LoadAsset", function()
	return InsertService:LoadAsset(MODEL_ID)
end)

-- Parent a clone to Workspace so world-space numbers are real.
if loaded then
	local clone = loaded:Clone()
	clone.Parent = workspace
	if clone:IsA("Model") then
		clone:PivotTo(CFrame.new(0, 50, 0))
		print("world: pivot moved to (0, 50, 0); bbox " .. fmt((clone:GetBoundingBox())))
	end
	clone:Destroy()
end

-- SurfaceAppearance from the uploaded image.
do
	local imageUri = "rbxassetid://" .. IMAGE_ID
	local ok, sa = pcall(function()
		return (AssetService :: any):CreateSurfaceAppearanceAsync({
			ColorMap = Content.fromUri(imageUri),
			NormalMap = Content.fromUri(imageUri),
			RoughnessMap = Content.fromUri(imageUri),
			MetalnessMap = Content.fromUri(imageUri),
		})
	end)
	print("surfaceAppearance: ok=" .. tostring(ok) .. " result " .. tostring(sa))
	if ok and sa then
		print("surfaceAppearance: class " .. sa.ClassName)
		local mp = Instance.new("Part")
		mp.Anchored = true
		mp.Parent = workspace
		local okP, errP = pcall(function()
			sa.Parent = mp
		end)
		print("surfaceAppearance: parent to Part ok=" .. tostring(okP) .. " " .. tostring(errP))
		mp:Destroy()
	end
	-- Older form: a table of asset-uri strings instead of Content values.
	local ok2, sa2 = pcall(function()
		return (AssetService :: any):CreateSurfaceAppearanceAsync({ ColorMap = imageUri })
	end)
	print("surfaceAppearance (string uri): ok=" .. tostring(ok2) .. " result " .. tostring(sa2))
end

-- Package contents.
do
	local ok, pages = pcall(function()
		return AssetService:GetAssetIdsForPackageAsync(MODEL_ID)
	end)
	print("packageIds: ok=" .. tostring(ok) .. " " .. (if ok then "" else tostring(pages)))
	if ok and pages then
		local okP, page = pcall(function()
			return pages:GetCurrentPage()
		end)
		if okP then
			for i, id in page do
				print("packageIds: " .. tostring(i) .. " -> " .. tostring(id))
			end
		else
			print("packageIds: page read failed " .. tostring(page))
		end
	end
end

print("SMOKE PASS")
return true
