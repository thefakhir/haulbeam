// The mutation look on one bot, added by each client for its own Lite mode (art bible 2.7 and
// 5.4): tints on the bot's own parts, at most one overlay shell, the aura particles, one light,
// and the Ionized arc. What to add is planned in shared/weather/mutationLook.ts (budgets and
// all); this file only builds it and takes it all away again. FleetView calls it next to the
// rarity look, so it comes off when the dock goes far and back on when it comes near.
import { TweenService } from "@rbxts/services";
import { PulseBudget } from "shared/collection/looks";
import { PART_SLOT_ATTR } from "shared/fleet/contract";
import { BOT_MUTATIONS_ATTR } from "shared/weather/contract";
import { LookBudget, LookMaterial, MutationLookPlan, mutationLookPlan, patchCount } from "shared/weather/mutationLook";
import { AppliedLook } from "./RarityLook";

/** Slot attribute value on a mutation shell, so dock and Lite code can tell it from the bot's own parts. */
export const MUTATION_SHELL_SLOT = "mutation-shell";

const NOTHING: AppliedLook = { shells: [], remove: () => undefined };

function material(name: LookMaterial): Enum.Material {
	if (name === "Neon") return Enum.Material.Neon;
	if (name === "Foil") return Enum.Material.Foil;
	if (name === "Ice") return Enum.Material.Ice;
	if (name === "Glass") return Enum.Material.Glass;
	return Enum.Material.SmoothPlastic;
}

function volume(p: BasePart): number {
	return p.Size.X * p.Size.Y * p.Size.Z;
}

/** Indices of the parts in a slot, largest first. */
function slotIndices(parts: ReadonlyArray<BasePart>, slot: string): Array<number> {
	const out = new Array<number>();
	parts.forEach((p, i) => {
		if (p.GetAttribute(PART_SLOT_ATTR) === slot) out.push(i);
	});
	out.sort((a, b) => volume(parts[a]) > volume(parts[b]));
	return out;
}

/** The mutation ids on a bot model (from the server's Mutations attribute). */
export function mutationsOf(model: Model): Array<string> {
	const raw = model.GetAttribute(BOT_MUTATIONS_ATTR);
	if (!typeIs(raw, "string") || raw === "") return [];
	return raw.split(",");
}

/** The parts a tint target covers. */
function targets(parts: ReadonlyArray<BasePart>, target: "trim" | "primaryPatches" | "primary"): Array<BasePart> {
	const trim = slotIndices(parts, "trim").map((i) => parts[i]);
	const primary = slotIndices(parts, "primary").map((i) => parts[i]);
	if (target === "trim") return trim.size() > 0 ? trim : primary.size() > 0 ? [primary[primary.size() - 1]] : [];
	if (target === "primary") return primary;
	// Patches: the smallest ~30% of the Primary parts; with too few for a patch, the trim.
	const n = patchCount(primary.size());
	if (n === 0) return trim;
	const out = new Array<BasePart>();
	for (let i = primary.size() - n; i < primary.size(); i++) out.push(primary[i]);
	return out;
}

/**
 * Adds the mutation look to one bot. `parts` is the bot's own parts (no shells); `rarityExtras`
 * is how many parts the rarity look already added. Solar-Flared's pulse takes a slot from
 * `budget` and gives it back on remove(); with no slot its light holds steady.
 */
export function applyMutationLook(
	model: Model,
	parts: ReadonlyArray<BasePart>,
	lite: boolean,
	budget: PulseBudget,
	rarityExtras: number,
): AppliedLook {
	const muts = mutationsOf(model);
	if (muts.size() === 0) return NOTHING;
	const lookBudget: LookBudget = { ownParts: parts.size(), rarityExtras };
	const plan: MutationLookPlan = mutationLookPlan(muts, lite, lookBudget);
	const cleanups = new Array<() => void>();
	const shells = new Array<{ part: BasePart; sourceIndex: number }>();

	// Tints: remember each part's paint once, put it back on remove.
	const saved = new Map<BasePart, { color: Color3; material: Enum.Material }>();
	for (const tint of plan.tints) {
		for (const p of targets(parts, tint.target)) {
			if (!saved.has(p)) saved.set(p, { color: p.Color, material: p.Material });
			p.Color = Color3.fromHex(tint.hex);
			p.Material = material(tint.material);
		}
	}
	if (saved.size() > 0) {
		cleanups.push(() => {
			for (const [p, s] of saved) {
				if (!p.Parent) continue;
				p.Color = s.color;
				p.Material = s.material;
			}
		});
	}

	const primaries = slotIndices(parts, "primary");
	const core = primaries.size() > 0 ? parts[primaries[0]] : (model.PrimaryPart ?? parts[0]);

	if (plan.shell && primaries.size() > 0) {
		const index = primaries[0];
		const source = parts[index];
		const shell = source.Clone();
		for (const child of shell.GetChildren()) child.Destroy();
		shell.Name = "MutationShell";
		shell.SetAttribute(PART_SLOT_ATTR, MUTATION_SHELL_SLOT);
		shell.Material = material(plan.shell.material);
		shell.Color = Color3.fromHex(plan.shell.hex);
		shell.Transparency = 1 - plan.shell.opacity;
		shell.Size = source.Size.mul(plan.shell.scale);
		shell.CFrame = source.CFrame;
		shell.Anchored = true;
		shell.CanCollide = false;
		shell.CanQuery = false;
		shell.CanTouch = false;
		shell.CastShadow = false;
		shell.Parent = source.Parent;
		shells.push({ part: shell, sourceIndex: index });
		cleanups.push(() => shell.Destroy());
	}

	if (core !== undefined) {
		for (const p of plan.particles) {
			const emitter = new Instance("ParticleEmitter");
			emitter.Name = `Aura_${p.mutation}`;
			emitter.Color = new ColorSequence(Color3.fromHex(p.hex));
			emitter.LightEmission = 0.6;
			emitter.Lifetime = new NumberRange(p.lifetimeSeconds * 0.8, p.lifetimeSeconds);
			// Steady state: rate x lifetime particles alive, which the plan keeps within 12 per bot.
			emitter.Rate = p.count / p.lifetimeSeconds;
			emitter.Speed = new NumberRange(p.speed * 0.5, p.speed);
			emitter.SpreadAngle = new Vector2(180, 180);
			emitter.Size = new NumberSequence(p.size);
			emitter.Transparency = new NumberSequence([
				new NumberSequenceKeypoint(0, 1),
				new NumberSequenceKeypoint(0.2, 0.2),
				new NumberSequenceKeypoint(1, 1),
			]);
			emitter.Parent = core;
			cleanups.push(() => emitter.Destroy());
		}

		if (plan.light) {
			const l = plan.light;
			const attachment = new Instance("Attachment");
			attachment.Name = "MutationLight";
			attachment.Position = l.under ? new Vector3(0, -core.Size.Y / 2, 0) : new Vector3();
			attachment.Parent = core;
			const light = new Instance("PointLight");
			light.Color = Color3.fromHex(l.hex);
			light.Brightness = l.brightness;
			light.Range = l.range;
			light.Shadows = false;
			light.Parent = attachment;
			cleanups.push(() => attachment.Destroy());
			if (l.pulseSeconds !== undefined && budget.tryAcquire()) {
				const tween = TweenService.Create(
					light,
					new TweenInfo(l.pulseSeconds / 2, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut, -1, true),
					{ Brightness: l.brightness * 0.25 },
				);
				tween.Play();
				cleanups.push(() => {
					tween.Cancel();
					budget.release();
				});
			}
		}

		if (plan.arc) {
			const a = plan.arc;
			const half = core.Size.mul(0.5);
			const a0 = new Instance("Attachment");
			const a1 = new Instance("Attachment");
			a0.Parent = core;
			a1.Parent = core;
			const beam = new Instance("Beam");
			beam.Name = "IonArc";
			beam.Attachment0 = a0;
			beam.Attachment1 = a1;
			beam.Color = new ColorSequence(Color3.fromHex(a.hex));
			beam.LightEmission = 1;
			beam.Width0 = 0.08;
			beam.Width1 = 0.08;
			beam.Segments = 6;
			beam.Enabled = false;
			beam.Parent = core;
			let alive = true;
			const rng = new Random();
			task.spawn(() => {
				while (alive) {
					task.wait(rng.NextNumber(a.minGapSeconds, a.maxGapSeconds));
					if (!alive || !beam.Parent) break;
					a0.Position = new Vector3(rng.NextNumber(-half.X, half.X), half.Y, rng.NextNumber(-half.Z, half.Z));
					a1.Position = new Vector3(rng.NextNumber(-half.X, half.X), -half.Y * 0.5, rng.NextNumber(-half.Z, half.Z));
					beam.CurveSize0 = rng.NextNumber(-1, 1);
					beam.CurveSize1 = rng.NextNumber(-1, 1);
					beam.Enabled = true;
					task.wait(a.flashSeconds);
					if (beam.Parent) beam.Enabled = false;
				}
			});
			cleanups.push(() => {
				alive = false;
				beam.Destroy();
				a0.Destroy();
				a1.Destroy();
			});
		}
	}

	let removed = false;
	return {
		shells,
		remove: () => {
			if (removed) return;
			removed = true;
			for (const c of cleanups) c();
		},
	};
}
