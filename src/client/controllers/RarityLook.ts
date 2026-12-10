// The parts of a bot's rarity look that each client adds for itself (bible 2.7): the Epic shell
// and the Legendary pulse and PointLight. The server already painted the glow in the tier colour;
// these extras depend on this client's Lite mode, so they never come from the server. The plan
// (what to add, and the numbers) is pure and lives in shared/collection/looks.
import { TweenService } from "@rbxts/services";
import { isRarityId } from "shared/collection/catalog";
import { glowSafeHex } from "shared/art/style";
import { PulseBudget, rarityLookPlan } from "shared/collection/looks";
import { BOT_ATTR, PART_SLOT_ATTR } from "shared/fleet/contract";

/** Slot attribute value on a shell copy, so the dock code can tell it from the bot's own parts. */
export const SHELL_SLOT = "shell";
const WHITE = new Color3(1, 1, 1);

/** What one bot's look added; remove() takes it all away again. */
export interface AppliedLook {
	/** Shell copies, each with the index of the part it copies (in the parts list it was given). */
	readonly shells: ReadonlyArray<{ readonly part: BasePart; readonly sourceIndex: number }>;
	readonly remove: () => void;
}

const NOTHING: AppliedLook = { shells: [], remove: () => undefined };

function volume(p: BasePart): number {
	return p.Size.X * p.Size.Y * p.Size.Z;
}

function largest(parts: ReadonlyArray<BasePart>, slot: string): number | undefined {
	let best: number | undefined;
	parts.forEach((p, i) => {
		if (p.GetAttribute(PART_SLOT_ATTR) !== slot) return;
		if (best === undefined || volume(p) > volume(parts[best])) best = i;
	});
	return best;
}

function makeShell(source: BasePart, colorHex: string, opacity: number, scale: number): BasePart {
	const shell = source.Clone();
	for (const child of shell.GetChildren()) child.Destroy();
	shell.Name = "RarityShell";
	shell.SetAttribute(PART_SLOT_ATTR, SHELL_SLOT);
	shell.Material = Enum.Material.ForceField;
	shell.Color = Color3.fromHex(colorHex);
	shell.Transparency = 1 - opacity;
	shell.Size = source.Size.mul(scale);
	shell.CFrame = source.CFrame;
	shell.Anchored = true;
	shell.CanCollide = false;
	shell.CanQuery = false;
	shell.CanTouch = false;
	shell.CastShadow = false;
	shell.Parent = source.Parent;
	return shell;
}

/**
 * Adds the rarity extras to one bot model. `parts` is the bot's own parts (no shells). The pulse
 * takes a slot from `budget` and gives it back on remove(); with no slot the glow holds still.
 */
export function applyRarityLook(model: Model, parts: ReadonlyArray<BasePart>, lite: boolean, budget: PulseBudget): AppliedLook {
	const rarity = model.GetAttribute(BOT_ATTR.rarity);
	if (!isRarityId(rarity)) return NOTHING;
	const plan = rarityLookPlan(rarity, lite);
	const cleanups = new Array<() => void>();
	const shells = new Array<{ part: BasePart; sourceIndex: number }>();

	if (plan.shell) {
		const index = largest(parts, "primary");
		if (index !== undefined) {
			const shell = makeShell(parts[index], plan.colorHex, plan.shell.opacity, plan.shell.scale);
			shells.push({ part: shell, sourceIndex: index });
			cleanups.push(() => shell.Destroy());
		}
	}

	const glowIndex = largest(parts, "glow");
	let light: PointLight | undefined;
	if (plan.pointLight && glowIndex !== undefined) {
		light = new Instance("PointLight");
		light.Name = "RarityLight";
		light.Color = Color3.fromHex(plan.colorHex);
		light.Brightness = plan.pointLight.brightness;
		light.Range = math.min(60, plan.pointLight.rangePerHeight * model.GetExtentsSize().Y);
		light.Shadows = false;
		light.Parent = parts[glowIndex];
		const made = light;
		cleanups.push(() => made.Destroy());
	}

	// The pulse only runs on glow parts still in the tier colour (the Prototype variant's white
	// glow wins over the tier and does not pulse).
	// The server caps pale tier glow (BotBuilder botGlowHex), so compare against the capped colour.
	const tierGlow = Color3.fromHex(glowSafeHex(plan.glowHex));
	const glows = parts.filter(
		(p) => p.GetAttribute(PART_SLOT_ATTR) === "glow" && p.Color.ToHex().upper() === tierGlow.ToHex().upper(),
	);
	if (plan.pulse && glows.size() > 0 && budget.tryAcquire()) {
		const pulse = plan.pulse;
		const base = Color3.fromHex(plan.colorHex);
		const value = new Instance("NumberValue");
		value.Value = pulse.lowLerp;
		const low = plan.pointLight?.brightnessLow;
		const high = plan.pointLight?.brightness;
		const conn = value.Changed.Connect((v) => {
			const c = base.Lerp(WHITE, v);
			for (const g of glows) if (g.Parent) g.Color = c;
			if (light && low !== undefined && high !== undefined) {
				const k = (v - pulse.lowLerp) / math.max(1e-6, pulse.peakLerp - pulse.lowLerp);
				light.Brightness = low + (high - low) * k;
			}
		});
		const tween = TweenService.Create(
			value,
			new TweenInfo(pulse.periodSeconds / 2, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut, -1, true),
			{ Value: pulse.peakLerp },
		);
		tween.Play();
		cleanups.push(() => {
			tween.Cancel();
			conn.Disconnect();
			value.Destroy();
			for (const g of glows) if (g.Parent) g.Color = tierGlow;
			budget.release();
		});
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
