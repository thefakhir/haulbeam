--!strict
-- ts-import-shim: run roblox-ts output in Lune, without Roblox.
--
-- roblox-ts emits code like
--   local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("rbxts_include"):WaitForChild("RuntimeLib"))
--   local x = TS.import(script, game:GetService("ReplicatedStorage"), "TS", "formulas")
-- so it needs `game`, `script`, instance objects with Name/Parent/ClassName/WaitForChild, and a
-- `require` that takes a ModuleScript. This file builds those from a Rojo project file: every
-- `$path` in the project becomes a tree of fake instances over the files on disk (folders,
-- ModuleScripts from .luau/.lua files, init files), built lazily so node_modules is only read
-- when something imports from it. pnpm symlinks are followed like normal folders.
--
-- The runtime is the stock roblox-ts RuntimeLib from include/, loaded with a stub Promise and a
-- stub RunService. TS.import, TS.instanceof, TS.try and the rest work unchanged. Promise does
-- not: all tested logic is synchronous, and any Promise use fails loudly.
--
-- Anything that is not emulated (other services, Instance.new, task, etc.) errors on use, so a
-- spec cannot silently pass by touching Roblox APIs.

local fs = require("@lune/fs")
local luau = require("@lune/luau")
local serde = require("@lune/serde")

export type FakeInstance = {
	Name: string,
	ClassName: string,
	Parent: FakeInstance?,
	FilePath: string?,
}

local Shim = {}

local instanceMeta = {}
local instanceMethods = {}

local function joinPath(a: string, b: string): string
	if string.sub(a, -1) == "/" then
		return a .. b
	end
	return a .. "/" .. b
end

local function stripLuauExt(name: string): (string?, string?)
	-- returns base name and class for a script file, or nil if the file is not a script
	for _, ext in { ".luau", ".lua" } do
		if string.sub(name, -#ext) == ext then
			local base = string.sub(name, 1, -#ext - 1)
			if string.sub(base, -7) == ".server" then
				return string.sub(base, 1, -8), "Script"
			elseif string.sub(base, -7) == ".client" then
				return string.sub(base, 1, -8), "LocalScript"
			end
			return base, "ModuleScript"
		end
	end
	return nil, nil
end

local function newInstance(name: string, className: string, parent: any?): any
	local inst = setmetatable({
		_name = name,
		_className = className,
		_parent = parent,
		_children = {} :: { any },
		_childrenByName = {} :: { [string]: any },
		_dir = nil :: string?, -- folder to read children from, lazily
		_loaded = false,
		_file = nil :: string?, -- script source file
	}, instanceMeta)
	if parent then
		table.insert(parent._children, inst)
		if parent._childrenByName[name] == nil then
			parent._childrenByName[name] = inst
		end
	end
	return inst
end

local function findInitFile(dir: string): (string?, string?)
	for _, candidate in
		{ "init.luau", "init.lua", "init.server.luau", "init.server.lua", "init.client.luau", "init.client.lua" }
	do
		local p = joinPath(dir, candidate)
		if fs.isFile(p) then
			local _, class = stripLuauExt(candidate)
			return p, class
		end
	end
	return nil, nil
end

-- Make `inst` stand for folder `dir` (Rojo $path to a directory).
local function bindDir(inst: any, dir: string)
	inst._dir = dir
	local initFile, initClass = findInitFile(dir)
	if initFile then
		inst._file = initFile
		inst._className = initClass
	end
end

local function loadChildren(inst: any)
	if inst._loaded then
		return
	end
	inst._loaded = true
	local dir = inst._dir
	if not dir then
		return
	end
	local names = fs.readDir(dir)
	table.sort(names)
	for _, entry in names do
		local full = joinPath(dir, entry)
		if fs.isDir(full) then
			if inst._childrenByName[entry] == nil then
				local child = newInstance(entry, "Folder", inst)
				bindDir(child, full)
			end
		else
			local base, class = stripLuauExt(entry)
			if base and class and base ~= "init" and inst._childrenByName[base] == nil then
				local child = newInstance(base, class, inst)
				child._file = full
				child._loaded = true
			end
		end
	end
end

function instanceMethods.FindFirstChild(self: any, name: string): any?
	loadChildren(self)
	return self._childrenByName[name]
end

function instanceMethods.WaitForChild(self: any, name: string): any
	local child = instanceMethods.FindFirstChild(self, name)
	if child == nil then
		error(
			`ts-import-shim: {instanceMethods.GetFullName(self)} has no child "{name}" (nothing would ever arrive in Lune)`,
			2
		)
	end
	return child
end

function instanceMethods.GetChildren(self: any): { any }
	loadChildren(self)
	return table.clone(self._children)
end

function instanceMethods.GetFullName(self: any): string
	local parts = {}
	local cur = self
	while cur and cur._className ~= "DataModel" do
		table.insert(parts, 1, cur._name)
		cur = cur._parent
	end
	return table.concat(parts, ".")
end

function instanceMethods.IsA(self: any, className: string): boolean
	return self._className == className
end

function instanceMethods.FindFirstAncestorWhichIsA(self: any, className: string): any?
	local cur = self._parent
	while cur do
		if cur._className == className then
			return cur
		end
		cur = cur._parent
	end
	return nil
end

instanceMeta.__index = function(self: any, key: string): any
	if string.sub(key, 1, 1) == "_" then
		-- internal fields that are unset (for example _parent on the DataModel)
		return nil
	elseif key == "Name" then
		return rawget(self, "_name")
	elseif key == "ClassName" then
		return rawget(self, "_className")
	elseif key == "Parent" then
		return rawget(self, "_parent")
	end
	local method = instanceMethods[key]
	if method then
		return method
	end
	-- Roblox allows `parent.ChildName`; emulate it, but fail loudly on anything unknown.
	local child = instanceMethods.FindFirstChild(self, key)
	if child then
		return child
	end
	error(`ts-import-shim: "{key}" is not a member of {instanceMethods.GetFullName(self)} (not emulated in Lune)`, 2)
end
instanceMeta.__newindex = function(self: any, key: string, value: any)
	if string.sub(key, 1, 1) == "_" then
		rawset(self, key, value)
		return
	end
	error(`ts-import-shim: cannot set "{key}" on {instanceMethods.GetFullName(self)} (not emulated in Lune)`, 2)
end
instanceMeta.__tostring = function(self: any): string
	return rawget(self, "_name")
end

-- Build the fake DataModel from a Rojo project node.
local function buildNode(inst: any, node: { [string]: any }, projectDir: string)
	local path = node["$path"]
	if type(path) == "string" then
		local full = joinPath(projectDir, path)
		if fs.isDir(full) then
			bindDir(inst, full)
		elseif fs.isFile(full) then
			local base, class = stripLuauExt(full)
			if base and class then
				inst._file = full
				inst._className = class
			end
		end
		-- A missing path is allowed (for example out-test before the first compile); requires then fail loudly.
	end
	for key, value in node do
		if string.sub(key, 1, 1) ~= "$" and type(value) == "table" then
			local className = value["$className"] or "Folder"
			local child = newInstance(key, className, inst)
			buildNode(child, value, projectDir)
		end
	end
end

--[=[
	Create an environment for a Rojo project.
	opts.projectFile: path to the Rojo project (for example "test.project.json")
	opts.projectDir: folder the project's $path values are relative to (default ".")
]=]
function Shim.new(opts: { projectFile: string, projectDir: string? })
	local projectDir = opts.projectDir or "."
	local project = serde.decode("json", fs.readFile(opts.projectFile))
	local root = newInstance(project.name or "game", "DataModel", nil)
	buildNode(root, project.tree, projectDir)

	local self = {}
	local cache: { [any]: { value: any } } = {}
	local loading: { [any]: boolean } = {}
	local services: { [string]: any } = {}

	-- Minimal RunService: enough for the stock RuntimeLib. Lune is never Studio, a client or running.
	local runService = {
		IsStudio = function()
			return false
		end,
		IsRunning = function()
			return false
		end,
		IsClient = function()
			return false
		end,
		IsServer = function()
			return false
		end,
	}

	-- Promise stub: present so RuntimeLib loads, but any use is an error.
	local promiseStub = setmetatable({}, {
		__index = function(_, key)
			error(
				`ts-import-shim: Promise.{tostring(key)} is not available in Lune specs (tested logic must be synchronous)`,
				2
			)
		end,
	})

	local game = {}
	function game.GetService(_: any, name: string): any
		if name == "RunService" then
			return runService
		end
		local svc = services[name]
		if svc then
			return svc
		end
		svc = root._childrenByName[name]
		if svc == nil then
			error(`ts-import-shim: service "{name}" is not in the Rojo project and is not emulated in Lune`, 2)
		end
		services[name] = svc
		return svc
	end
	function game.IsLoaded(_: any): boolean
		return true
	end

	local shimRequire

	local function loadModule(moduleScript: any): any
		local file = rawget(moduleScript, "_file")
		if not file then
			error(`ts-import-shim: {instanceMethods.GetFullName(moduleScript)} has no source file`, 3)
		end
		local env = {
			script = moduleScript,
			game = game,
			require = shimRequire,
		}
		local chunk = luau.load(fs.readFile(file), {
			debugName = file,
			environment = env,
		})
		return chunk()
	end

	shimRequire = function(target: any): any
		if type(target) == "string" then
			error(`ts-import-shim: string require("{target}") is not supported in rbxtsc output`, 2)
		end
		if getmetatable(target) ~= instanceMeta then
			error("ts-import-shim: require expects a ModuleScript", 2)
		end
		-- The stub Promise module next to RuntimeLib.
		if target._name == "Promise" and target._parent and target._parent._name == "rbxts_include" then
			return promiseStub
		end
		if target._className ~= "ModuleScript" then
			error(
				`ts-import-shim: require expects a ModuleScript, got {target._className} {instanceMethods.GetFullName(
					target
				)}`,
				2
			)
		end
		local hit = cache[target]
		if hit then
			return hit.value
		end
		if loading[target] then
			error(`ts-import-shim: circular require of {instanceMethods.GetFullName(target)}`, 2)
		end
		loading[target] = true
		local value = loadModule(target)
		loading[target] = nil
		cache[target] = { value = value }
		return value
	end

	-- Find the instance whose source file is `file` (a path relative to projectDir, or absolute).
	function self.findByFile(file: string): any?
		local wanted = file
		local function walk(inst: any): any?
			if rawget(inst, "_file") == wanted then
				return inst
			end
			loadChildren(inst)
			for _, child in inst._children do
				-- Skip node_modules: specs never live there and reading it is slow.
				if child._name ~= "node_modules" then
					local found = walk(child)
					if found then
						return found
					end
				end
			end
			return nil
		end
		return walk(root)
	end

	-- Require a module by its compiled file path.
	function self.requireFile(file: string): any
		local inst = self.findByFile(file)
		if inst == nil then
			error(`ts-import-shim: no instance in the Rojo tree maps to {file}`)
		end
		return shimRequire(inst)
	end

	self.require = shimRequire
	self.game = game
	self.root = root
	return self
end

return Shim
