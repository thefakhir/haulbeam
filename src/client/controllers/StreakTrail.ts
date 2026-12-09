// The streak stamp beam trails (slice 15): a player who has earned a stamp leaves a short trail
// in its colour behind their beam emitter, seen by everyone. The server publishes the trail id on
// the player (DailyTrail: the highest stamp's trail); each client draws it for every player.
// Lite form: a shorter trail with no light emission.
import { Players } from "@rbxts/services";
import { BOLT9 } from "shared/content/generatedBolt9";
import { DAILY_ATTR } from "shared/daily/contract";
import { isLite, onLiteChanged } from "client/settings/lite";

const TRAIL = "HaulbeamStreakTrail";
const TOP = "HaulbeamStreakTrailTop";
const BOTTOM = "HaulbeamStreakTrailBottom";

function colourOf(trail: unknown): Color3 | undefined {
	if (!typeIs(trail, "string")) return undefined;
	for (const t of BOLT9.streakTiers) if (t.trail === trail) return Color3.fromHex(t.mainHex);
	return undefined;
}

function clearOn(character: Model): void {
	const root = character.FindFirstChild("HumanoidRootPart");
	if (!root) return;
	for (const name of [TRAIL, TOP, BOTTOM]) root.FindFirstChild(name)?.Destroy();
}

function apply(player: Player): void {
	const character = player.Character;
	if (!character) return;
	clearOn(character);
	const colour = colourOf(player.GetAttribute(DAILY_ATTR.trail));
	const root = character.FindFirstChild("HumanoidRootPart");
	if (colour === undefined || !root || !root.IsA("BasePart")) return;
	const lite = isLite();
	// Beside the emitter hand, a little behind the body.
	const top = new Instance("Attachment");
	top.Name = TOP;
	top.Position = new Vector3(1, 0.8, 0.6);
	top.Parent = root;
	const bottom = new Instance("Attachment");
	bottom.Name = BOTTOM;
	bottom.Position = new Vector3(1, 0.2, 0.6);
	bottom.Parent = root;
	const trail = new Instance("Trail");
	trail.Name = TRAIL;
	trail.Attachment0 = top;
	trail.Attachment1 = bottom;
	trail.Color = new ColorSequence(colour);
	trail.Transparency = new NumberSequence(0.2, 1);
	trail.Lifetime = lite ? 0.25 : 0.6;
	trail.LightEmission = lite ? 0 : 0.8;
	trail.FaceCamera = true;
	trail.Parent = root;
}

export function startStreakTrails(): void {
	const watch = (player: Player) => {
		player.GetAttributeChangedSignal(DAILY_ATTR.trail).Connect(() => apply(player));
		player.CharacterAdded.Connect((character) => {
			character.WaitForChild("HumanoidRootPart", 10);
			apply(player);
		});
		apply(player);
	};
	for (const p of Players.GetPlayers()) watch(p);
	Players.PlayerAdded.Connect(watch);
	onLiteChanged(() => {
		for (const p of Players.GetPlayers()) apply(p);
	});
}
