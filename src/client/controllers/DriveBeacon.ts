// The Salvage Drive beacon on this client: the contributors' names scrolling on a sign above the
// mast, and during a Bonus Storm green upward sparks from the lamp (bible 5.4, #7DFF6A). The server
// builds the mast (Drive.ts) and may rebuild it once the art loads, so this follows the Model by
// name. Lite mode: no sparks; the lamp turns green during a storm and the names still scroll.
import { RunService, Workspace } from "@rbxts/services";
import { BEACON_NAME, DRIVE_ATTR, beaconText, decodeNames } from "shared/drive/contract";
import { PART_SLOT_ATTR } from "shared/fleet/contract";
import { isLite, onLiteChanged } from "../settings/lite";
import { COLORS, uiFont } from "../ui/theme";

const STORM_GREEN = Color3.fromHex("#7DFF6A");
/** How fast the names scroll, in sign pixels per second. */
const SCROLL_PX_PER_SECOND = 60;
const SIGN_WIDTH_PX = 360;
/** At most this many sparks alive at once (rate x lifetime), inside the per-effect budget. */
const SPARK_RATE = 8;
const SPARK_LIFETIME = 1.5;

interface Dressed {
	readonly sign: BillboardGui;
	readonly text: TextLabel;
	readonly sparks: ParticleEmitter;
	readonly lamp?: BasePart;
	readonly lampColor?: Color3;
}

function findLamp(model: Model): BasePart | undefined {
	let best: BasePart | undefined;
	for (const d of model.GetDescendants()) {
		if (d.IsA("BasePart") && d.GetAttribute(PART_SLOT_ATTR) === "glow") {
			if (!best || d.Position.Y > best.Position.Y) best = d;
		}
	}
	return best;
}

function dress(model: Model): Dressed {
	const [cf, size] = model.GetBoundingBox();
	const top = cf.Position.Y + size.Y / 2;
	const anchor = new Instance("Part");
	anchor.Name = "DriveSignAnchor";
	anchor.Anchored = true;
	anchor.CanCollide = false;
	anchor.CanQuery = false;
	anchor.CanTouch = false;
	anchor.Transparency = 1;
	anchor.Size = new Vector3(0.2, 0.2, 0.2);
	anchor.Position = new Vector3(cf.Position.X, top, cf.Position.Z);
	anchor.Parent = model;

	const sign = new Instance("BillboardGui");
	sign.Name = "DriveNames";
	sign.Size = UDim2.fromOffset(SIGN_WIDTH_PX, 40);
	sign.StudsOffset = new Vector3(0, 2.5, 0);
	sign.MaxDistance = 160;
	sign.LightInfluence = 0;
	sign.Adornee = anchor;
	const clip = new Instance("Frame");
	clip.BackgroundColor3 = COLORS.glassTint;
	clip.BackgroundTransparency = 0.35;
	clip.ClipsDescendants = true;
	clip.Size = UDim2.fromScale(1, 1);
	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(0, 8);
	corner.Parent = clip;
	clip.Parent = sign;
	const text = new Instance("TextLabel");
	text.BackgroundTransparency = 1;
	text.AutomaticSize = Enum.AutomaticSize.X;
	text.Size = UDim2.fromScale(0, 1);
	text.FontFace = uiFont(Enum.FontWeight.Bold);
	text.TextSize = 22;
	text.TextColor3 = COLORS.textPrimary;
	text.TextXAlignment = Enum.TextXAlignment.Left;
	text.Parent = clip;
	sign.Parent = anchor;

	const lamp = findLamp(model);
	const at = new Instance("Attachment");
	at.Name = "StormSparks";
	at.Parent = lamp ?? anchor;
	const sparks = new Instance("ParticleEmitter");
	sparks.Color = new ColorSequence(STORM_GREEN);
	sparks.LightEmission = 1;
	sparks.Lifetime = new NumberRange(SPARK_LIFETIME * 0.7, SPARK_LIFETIME);
	sparks.Rate = SPARK_RATE;
	sparks.Speed = new NumberRange(8, 14);
	sparks.SpreadAngle = new Vector2(15, 15);
	sparks.EmissionDirection = Enum.NormalId.Top;
	sparks.Acceleration = new Vector3(0, -4, 0);
	sparks.Size = new NumberSequence([new NumberSequenceKeypoint(0, 0.35), new NumberSequenceKeypoint(1, 0)]);
	sparks.Transparency = new NumberSequence([new NumberSequenceKeypoint(0, 0), new NumberSequenceKeypoint(1, 1)]);
	sparks.Enabled = false;
	sparks.Parent = at;
	return { sign, text, sparks, lamp, lampColor: lamp?.Color };
}

export function startDriveBeacon(folder: Instance): void {
	let current: Dressed | undefined;
	let offset = 0;

	const stormOn = () => {
		const ends = folder.GetAttribute(DRIVE_ATTR.stormEndsAt);
		return typeIs(ends, "number") && ends > Workspace.GetServerTimeNow();
	};
	const applyStorm = () => {
		if (!current) return;
		const storm = stormOn();
		current.sparks.Enabled = storm && !isLite();
		if (current.lamp && current.lampColor) current.lamp.Color = storm ? STORM_GREEN : current.lampColor;
	};
	const applyNames = () => {
		if (!current) return;
		current.text.Text = beaconText(decodeNames(folder.GetAttribute(DRIVE_ATTR.names)));
		offset = 0;
	};
	const attach = (model: Instance) => {
		if (model.Name !== BEACON_NAME || !model.IsA("Model")) return;
		// A Model can arrive before all its parts have replicated: wait for parts, then a beat more.
		const deadline = os.clock() + 5;
		while (model.FindFirstChildWhichIsA("BasePart", true) === undefined && os.clock() < deadline) task.wait(0.1);
		task.wait(0.5);
		if (model.Parent === undefined) return;
		const [ok, result] = pcall(() => dress(model));
		if (!ok) {
			warn(`[Haulbeam] beacon dressing failed: ${tostring(result)}`);
			return;
		}
		current = result;
		applyNames();
		applyStorm();
	};

	Workspace.ChildAdded.Connect((child) => task.spawn(attach, child));
	const existing = Workspace.FindFirstChild(BEACON_NAME);
	if (existing) task.spawn(attach, existing);
	folder.GetAttributeChangedSignal(DRIVE_ATTR.names).Connect(applyNames);
	folder.GetAttributeChangedSignal(DRIVE_ATTR.stormEndsAt).Connect(applyStorm);
	onLiteChanged(applyStorm);

	let stormCheck = 0;
	RunService.Heartbeat.Connect((dt) => {
		if (!current || current.sign.Parent === undefined) return;
		// The marquee: the line enters from the right and leaves on the left, then loops.
		const width = current.text.TextBounds.X;
		offset += dt * SCROLL_PX_PER_SECOND;
		if (offset > SIGN_WIDTH_PX + width) offset = 0;
		current.text.Position = UDim2.fromOffset(SIGN_WIDTH_PX - offset, 0);
		// The storm ends on the clock, with no attribute change: check twice a second.
		stormCheck += dt;
		if (stormCheck >= 0.5) {
			stormCheck = 0;
			applyStorm();
		}
	});
}
