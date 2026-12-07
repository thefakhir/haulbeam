// WreckDrift: animates every drifting wreck locally from its seed and the server clock.
//
// The server publishes logical wrecks in ReplicatedStorage.WreckFeed (see shared/tow/contract)
// and never moves them. Each client builds one anchored placeholder part per wreck and moves it
// every frame with sampleDrift(spec, Workspace:GetServerTimeNow()), so every player sees the
// same path. A wreck that is being towed (TowedBy set, or its physical copy present in
// Workspace.Wrecks) hides its local copy: the physical wreck is the one that moves then.

import { Players, ReplicatedStorage, RunService, Workspace } from "@rbxts/services";
import {
	ATTR_WRECK_ID,
	PHYSICAL_WRECKS_FOLDER,
	readWreckSpec,
	WRECK_ATTR,
	WRECK_FEED_FOLDER,
} from "shared/tow/contract";
import { driftWobble, DriftSpec, DriftWobble, sampleDrift } from "shared/tow/drift";
import { TargetCandidate } from "shared/tow/target";
import { COLORS } from "client/ui/theme";
import { attachLook, isFallback, waitTemplate } from "shared/art/attach";
import { pickLook } from "shared/art/fit";
import { WRECK_LOOKS } from "shared/generated/art";

/** The wreck type for a feed entry without a WreckType attribute (slice 1's only type). */
const DEFAULT_WRECK_TYPE_ID = "hull_fragment";

const DEFAULT_SIZE = new Vector3(4, 2, 3);
/** Slow yaw spin so a drifting wreck reads as adrift (radians per second). */
const SPIN_RATE = 0.15;
const BEAM_ATTACHMENT = "HaulbeamBeamTarget";

interface LocalWreck {
	readonly id: string;
	readonly entry: Instance;
	/** Undefined until the entry's attributes are complete; the wreck stays hidden until then. */
	spec: DriftSpec | undefined;
	wobble: DriftWobble | undefined;
	readonly part: Part;
	readonly attachment: Attachment;
	connections: RBXScriptConnection[];
	/** The mesh look's parts (slice 1b), hidden and shown with the hitbox part. */
	lookParts: BasePart[];
}

export interface WreckDriftController {
	/** Free (not towed) wrecks with their current positions, for auto-targeting. */
	getTargets(): ReadonlyArray<TargetCandidate>;
	/** Where the beam should end for a wreck: the physical wreck if present, else the local copy. */
	getBeamAttachment(wreckId: string): Attachment | undefined;
	/** The physical (towed) wreck's position, if it exists. */
	getPhysicalPosition(wreckId: string): Vector3 | undefined;
	/** The physical (towed) wreck's part, if it exists (slice 3 reads its tow attributes). */
	getPhysicalPart(wreckId: string): BasePart | undefined;
	/** The local drifting copy of a wreck, if any (the first-time guide highlights it). */
	getLocalPart(wreckId: string): BasePart | undefined;
	/** Ids of the wrecks the server holds for the local player (the guide's scripted wrecks). */
	getHeldWrecks(): ReadonlyArray<string>;
}

/** The userId a feed entry is held for, or undefined when anyone may tow it. */
function heldFor(entry: Instance): number | undefined {
	const v = entry.GetAttribute(WRECK_ATTR.reservedFor);
	return typeIs(v, "number") && v !== 0 ? v : undefined;
}

function physicalWrecks(): Instance | undefined {
	return Workspace.FindFirstChild(PHYSICAL_WRECKS_FOLDER);
}

function findPhysical(wreckId: string): BasePart | undefined {
	const folder = physicalWrecks();
	if (folder === undefined) return undefined;
	for (const child of folder.GetChildren()) {
		if (child.GetAttribute(ATTR_WRECK_ID) !== wreckId) continue;
		if (child.IsA("BasePart")) return child;
		if (child.IsA("Model")) {
			const primary = child.PrimaryPart ?? child.FindFirstChildWhichIsA("BasePart");
			if (primary !== undefined) return primary;
		}
	}
	return undefined;
}

function ensureAttachment(part: BasePart): Attachment {
	const existing = part.FindFirstChild(BEAM_ATTACHMENT);
	if (existing !== undefined && existing.IsA("Attachment")) return existing;
	const a = new Instance("Attachment");
	a.Name = BEAM_ATTACHMENT;
	a.Parent = part;
	return a;
}

export function startWreckDrift(): WreckDriftController {
	const wrecks = new Map<string, LocalWreck>();
	const visible = new Map<string, boolean>();
	const localFolder = new Instance("Folder");
	localFolder.Name = "HaulbeamLocalWrecks";
	localFolder.Parent = Workspace;

	function physicalIds(): Set<string> {
		const ids = new Set<string>();
		const folder = physicalWrecks();
		if (folder === undefined) return ids;
		for (const child of folder.GetChildren()) {
			const id = child.GetAttribute(ATTR_WRECK_ID);
			if (typeIs(id, "string")) ids.add(id);
		}
		return ids;
	}

	function isTowed(w: LocalWreck, physical: Set<string>): boolean {
		// A wreck held for another player (their guide's scripted wreck) is not drawn or targeted here.
		const holder = heldFor(w.entry);
		if (holder !== undefined && holder !== Players.LocalPlayer.UserId) return true;
		const towedBy = w.entry.GetAttribute(WRECK_ATTR.towedBy);
		if (typeIs(towedBy, "number") && towedBy !== 0) return true;
		return physical.has(w.id);
	}

	function applyLook(w: LocalWreck) {
		const size = w.entry.GetAttribute(WRECK_ATTR.size);
		w.part.Size = typeIs(size, "Vector3") ? size : DEFAULT_SIZE;
		const hex = w.entry.GetAttribute(WRECK_ATTR.colorHex);
		const [ok, color] = pcall(() => Color3.fromHex(typeIs(hex, "string") ? hex : ""));
		w.part.Color = ok ? color : COLORS.wreckFallback;
	}

	function add(entry: Instance) {
		const id = entry.Name;
		if (wrecks.has(id)) return;
		const spec = readWreckSpec(entry);
		const part = new Instance("Part");
		part.Name = id;
		part.Anchored = true;
		part.CanCollide = false;
		part.CanQuery = false;
		part.CanTouch = false;
		part.CastShadow = false;
		part.Material = Enum.Material.SmoothPlastic;
		const w: LocalWreck = {
			id,
			entry,
			spec,
			wobble: spec === undefined ? undefined : driftWobble(spec),
			part,
			attachment: ensureAttachment(part),
			connections: [],
			lookParts: [],
		};
		applyLook(w);
		part.LocalTransparencyModifier = 1;
		part.Parent = localFolder;
		w.connections.push(
			entry.AttributeChanged.Connect(() => {
				const updated = readWreckSpec(entry);
				if (updated === undefined) return;
				w.spec = updated;
				w.wobble = driftWobble(updated);
				applyLook(w);
			}),
		);
		wrecks.set(id, w);
		dressLocal(w);
	}

	/**
	 * Welds the mesh look onto the local wreck once the server has published the template. The
	 * same look as the server's towed copy: both pick it from the wreck id. Without a mesh (still
	 * loading, fallback) the coloured block stays the look.
	 */
	function dressLocal(w: LocalWreck) {
		const typeId = w.entry.GetAttribute(WRECK_ATTR.type);
		const looks = WRECK_LOOKS[typeIs(typeId, "string") ? typeId : DEFAULT_WRECK_TYPE_ID] ?? [];
		const key = pickLook(w.id, looks);
		if (key === undefined) return;
		task.spawn(() => {
			const t = waitTemplate(key);
			if (t === undefined || isFallback(t) || wrecks.get(w.id) !== w) return;
			const [ok, parts] = pcall(() => attachLook(w.part, key, t));
			if (!ok || parts.size() === 0) return;
			w.lookParts = parts;
			w.part.Transparency = 1;
			const shown = visible.get(w.id) === true;
			for (const p of parts) p.LocalTransparencyModifier = shown ? 0 : 1;
		});
	}

	function remove(entry: Instance) {
		const w = wrecks.get(entry.Name);
		if (w === undefined || w.entry !== entry) return;
		for (const c of w.connections) c.Disconnect();
		w.part.Destroy();
		wrecks.delete(entry.Name);
		// Forget the visibility flag too, so an entry re-added under the same id starts fresh.
		visible.delete(entry.Name);
	}

	task.spawn(() => {
		const feed = ReplicatedStorage.WaitForChild(WRECK_FEED_FOLDER);
		feed.ChildAdded.Connect(add);
		feed.ChildRemoved.Connect(remove);
		for (const child of feed.GetChildren()) add(child);
	});

	RunService.RenderStepped.Connect(() => {
		const now = Workspace.GetServerTimeNow();
		const physical = physicalIds();
		const parts = new Array<BasePart>();
		const cframes = new Array<CFrame>();
		for (const [id, w] of wrecks) {
			const spec = w.spec;
			const wobble = w.wobble;
			const show = spec !== undefined && wobble !== undefined && !isTowed(w, physical);
			if (visible.get(id) !== show) {
				visible.set(id, show);
				w.part.LocalTransparencyModifier = show ? 0 : 1;
				for (const p of w.lookParts) p.LocalTransparencyModifier = show ? 0 : 1;
			}
			if (!show) continue;
			const p = sampleDrift(spec, now, wobble);
			const yaw = (now - spec.spawnTime) * SPIN_RATE;
			parts.push(w.part);
			cframes.push(new CFrame(p.x, p.y, p.z).mul(CFrame.Angles(0, yaw, 0)));
		}
		if (parts.size() > 0) Workspace.BulkMoveTo(parts, cframes, Enum.BulkMoveMode.FireCFrameChanged);
	});

	return {
		getTargets() {
			// Positions come from the drift path now, not from the parts: a part that has just
			// become visible has not been moved yet (it would sit at the origin for a frame).
			const now = Workspace.GetServerTimeNow();
			const physical = physicalIds();
			const out = new Array<TargetCandidate>();
			for (const [id, w] of wrecks) {
				const spec = w.spec;
				if (spec === undefined || w.wobble === undefined || isTowed(w, physical)) continue;
				out.push({ id, position: sampleDrift(spec, now, w.wobble) });
			}
			return out;
		},
		getLocalPart(wreckId) {
			return wrecks.get(wreckId)?.part;
		},
		getHeldWrecks() {
			const me = Players.LocalPlayer.UserId;
			const out = new Array<string>();
			for (const [id, w] of wrecks) if (heldFor(w.entry) === me) out.push(id);
			return out;
		},
		getBeamAttachment(wreckId) {
			const physical = findPhysical(wreckId);
			if (physical !== undefined) return ensureAttachment(physical);
			return wrecks.get(wreckId)?.attachment;
		},
		getPhysicalPosition(wreckId) {
			return findPhysical(wreckId)?.Position;
		},
		getPhysicalPart(wreckId) {
			return findPhysical(wreckId);
		},
	};
}
