// AssetLoader: loads every uploaded art model once, at boot, and keeps it as a template in
// ReplicatedStorage.HaulbeamArt for the server and clients to clone (Path A in
// art/design/roblox-constraints.md).
//
// For each model in src/shared/generated/art.ts:
//   1. no asset id yet            -> fallback "no_id" (never calls Roblox)
//   2. AssetService:LoadAssetAsync in pcall; failure -> fallback "load_failed"
//   3. no MeshPart matches a .glb part name (its own name, or its node wrapper's) -> fallback "empty"
//   4. otherwise: the template. Each MeshPart gets its slot's material and colour (the importer
//      drops them), CanCollide/CanQuery/CanTouch off, CollisionFidelity Box, Anchored; the
//      template is turned 180 degrees about Y (the importer turns .glb files around), and its
//      pivot is the .glb origin (base centre).
// A fallback template is one primitive box with the model's bounds and primary colour, so the
// game is always playable without a single approved mesh (plan 1.10). Every fallback is logged as
// the asset_fallback analytics event with the asset id and reason.
//
// The folder gets the attribute Ready = true when every model has a template, and LoadedCount /
// FallbackCount for the smoke test. Templates carry Fallback (bool) and FallbackReason.
import { AssetService, ReplicatedStorage } from "@rbxts/services";
import { ART_LOAD_TIMEOUT_SECONDS } from "shared/art/attach";
import { IMPORT_FACING_FIX_DEGREES } from "shared/art/fit";
import { AssetOutcome, FallbackReason, modelOutcome, shouldLoad, summarise } from "shared/art/loadPlan";
import { findPartForMesh, styleForPart } from "shared/art/style";
import { ART_MODEL_KEYS, ART_MODELS, ArtModel, ArtModelKey } from "shared/generated/art";
import { logAssetFallback } from "./Analytics";

/** ReplicatedStorage folder holding one template Model per art model key. */
export const ART_FOLDER = "HaulbeamArt";
export const ATTR_ART_READY = "Ready";
export const ATTR_FALLBACK = "Fallback";
export const ATTR_FALLBACK_REASON = "FallbackReason";

/** A model that has not loaded by then falls back with reason "timeout" (shared, so the client waits as long). */
const LOAD_TIMEOUT_SECONDS = ART_LOAD_TIMEOUT_SECONDS;

let folder: Folder | undefined;
const outcomes = new Array<AssetOutcome>();

function meshPartsOf(root: Instance): MeshPart[] {
	const out = new Array<MeshPart>();
	for (const d of root.GetDescendants()) if (d.IsA("MeshPart")) out.push(d);
	return out;
}

/**
 * Applies slot material and colour, makes the part visual only and renames it to its .glb node
 * name (props arrive as "<node>_mesh"; code looks parts up by node name, e.g. glow_beam_attach).
 * Returns false if the part is not in the .glb.
 */
function styleMeshPart(part: MeshPart, model: ArtModel): boolean {
	part.Anchored = true;
	part.CanCollide = false;
	part.CanQuery = false;
	part.CanTouch = false;
	part.Massless = true;
	pcall(() => (part.CollisionFidelity = Enum.CollisionFidelity.Box));
	const wrapper = part.Parent;
	const spec = findPartForMesh(model.parts, part.Name, wrapper?.IsA("Model") ? wrapper.Name : undefined);
	if (spec === undefined) return false;
	part.Name = spec.name;
	const style = styleForPart(spec, false);
	part.Material = Enum.Material[style.material];
	part.Color = Color3.fromHex(style.colorHex);
	part.Transparency = style.transparency;
	part.CastShadow = style.castShadow;
	part.SetAttribute("Slot", spec.slot);
	return true;
}

/** Builds the primitive fallback: one box with the model's bounds, primary colour, base at y = 0. */
function fallbackTemplate(model: ArtModel, reason: FallbackReason): Model {
	const m = new Instance("Model");
	m.Name = model.key;
	const min = model.boundsMin;
	const max = model.boundsMax;
	const size = new Vector3(math.max(max.x - min.x, 0.2), math.max(max.y - min.y, 0.2), math.max(max.z - min.z, 0.2));
	const box = new Instance("Part");
	box.Name = "fallback_box";
	box.Size = size;
	// Same axes as a loaded template: after the facing fix a template uses the .glb's own axes.
	box.CFrame = new CFrame((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
	const primary = model.parts.find((p) => p.slot === "primary") ?? model.parts[0];
	box.Color = Color3.fromHex(primary?.colorHex ?? "#5C6680");
	box.Material = Enum.Material.SmoothPlastic;
	box.Anchored = true;
	box.CanCollide = false;
	box.CanQuery = false;
	box.CanTouch = false;
	box.Parent = m;
	// With a PrimaryPart set, Roblox ignores WorldPivot and pivots the model at
	// PrimaryPart.CFrame * PivotOffset. This offset puts the pivot at the .glb origin (base
	// centre), like a loaded template, so PivotTo places the box's base, not its centre.
	m.PrimaryPart = box;
	box.PivotOffset = box.CFrame.Inverse();
	m.SetAttribute(ATTR_FALLBACK, true);
	m.SetAttribute(ATTR_FALLBACK_REASON, reason);
	return m;
}

/** Loads one model; returns the template and its outcome. Never throws. */
function loadModel(model: ArtModel): [Model, AssetOutcome] {
	if (!shouldLoad(model.assetId)) {
		const outcome = modelOutcome(model.key, model.assetId, false, 0, 0);
		return [fallbackTemplate(model, "no_id"), outcome];
	}
	const [ok, result] = pcall(() => AssetService.LoadAssetAsync(model.assetId));
	if (!ok || !typeIs(result, "Instance")) {
		warn(`[Haulbeam] art ${model.key} (${model.assetId}) failed to load: ${tostring(result)}`);
		return [fallbackTemplate(model, "load_failed"), modelOutcome(model.key, model.assetId, false, 0, 0)];
	}
	const loaded = result;
	// The .glb origin is the pivot of the inner Model (the outer wrapper's pivot is its box centre).
	const inner = loaded.FindFirstChildWhichIsA("Model");
	const originPivot = inner !== undefined ? inner.GetPivot() : new CFrame();
	const parts = meshPartsOf(loaded);
	let matched = 0;
	const template = new Instance("Model");
	template.Name = model.key;
	const fix = CFrame.Angles(0, math.rad(IMPORT_FACING_FIX_DEGREES), 0);
	for (const p of parts) {
		if (!styleMeshPart(p, model)) continue;
		matched += 1;
		// Re-express each part relative to the .glb origin, turned around so the front faces -Z.
		p.CFrame = fix.mul(originPivot.ToObjectSpace(p.CFrame));
		p.Parent = template;
	}
	loaded.Destroy();
	const outcome = modelOutcome(model.key, model.assetId, true, parts.size(), matched);
	if (outcome.kind === "fallback") {
		template.Destroy();
		return [fallbackTemplate(model, outcome.reason), outcome];
	}
	template.WorldPivot = new CFrame();
	template.SetAttribute(ATTR_FALLBACK, false);
	return [template, outcome];
}

/**
 * Loads every model, all at once in parallel, and returns when each has a template. Call once at
 * boot; it yields (about a second per cold load), so Boot runs it off the spawn path.
 */
export function loadAll(): void {
	if (folder !== undefined) return;
	const f = new Instance("Folder");
	f.Name = ART_FOLDER;
	f.Parent = ReplicatedStorage;
	folder = f;
	const done = new Set<ArtModelKey>();
	const finish = (key: ArtModelKey, template: Model, outcome: AssetOutcome) => {
		if (done.has(key)) {
			template.Destroy(); // finished after the timeout; its fallback is already in place
			return;
		}
		done.add(key);
		template.Parent = f;
		outcomes.push(outcome);
		if (outcome.kind === "fallback") logAssetFallback(ART_MODELS[key].assetId, outcome.reason);
	};
	for (const key of ART_MODEL_KEYS) {
		task.spawn(() => {
			const model = ART_MODELS[key];
			const [ok, result] = pcall(() => loadModel(model));
			if (ok) finish(key, result[0], result[1]);
			else finish(key, fallbackTemplate(model, "load_failed"), modelOutcome(key, model.assetId, false, 0, 0));
		});
	}
	const deadline = os.clock() + LOAD_TIMEOUT_SECONDS;
	while (done.size() < ART_MODEL_KEYS.size() && os.clock() < deadline) task.wait(0.1);
	for (const key of ART_MODEL_KEYS) {
		if (done.has(key)) continue;
		const model = ART_MODELS[key];
		finish(key, fallbackTemplate(model, "timeout"), { kind: "fallback", key, assetId: model.assetId, reason: "timeout" });
	}
	const s = summarise(outcomes);
	f.SetAttribute("LoadedCount", s.loaded);
	f.SetAttribute("FallbackCount", s.fallback);
	f.SetAttribute(ATTR_ART_READY, true);
	print(`[Haulbeam] art: ${s.loaded} of ${s.total} models loaded, ${s.fallback} on fallback`);
}

/**
 * The art folder: this module's own, or the one in ReplicatedStorage when this copy of the module
 * did not run loadAll (code that requires the modules separately, such as the smoke tests).
 */
function artFolder(): Instance | undefined {
	return folder ?? ReplicatedStorage.FindFirstChild(ART_FOLDER);
}

/** True once loadAll has given every model its template (mesh or fallback). */
export function isReady(): boolean {
	return artFolder()?.GetAttribute(ATTR_ART_READY) === true;
}

/** Yields until isReady(), or until a little after the load timeout. Returns isReady(). */
export function waitReady(): boolean {
	const deadline = os.clock() + LOAD_TIMEOUT_SECONDS + 15;
	while (!isReady() && os.clock() < deadline) task.wait(0.25);
	return isReady();
}

/** Every model's outcome so far (for the smoke test and logs). */
export function getOutcomes(): ReadonlyArray<AssetOutcome> {
	return outcomes;
}

/** The template for a key (loaded or fallback). Undefined only before loadAll has run. */
export function template(key: ArtModelKey): Model | undefined {
	const t = artFolder()?.FindFirstChild(key);
	return t !== undefined && t.IsA("Model") ? t : undefined;
}

/** A clone of the template, pivoted at `at`. Undefined only before loadAll has run. */
export function spawnArt(key: ArtModelKey, at: CFrame, parent: Instance): Model | undefined {
	const t = template(key);
	if (t === undefined) return undefined;
	const m = t.Clone();
	m.PivotTo(at);
	m.Parent = parent;
	return m;
}
