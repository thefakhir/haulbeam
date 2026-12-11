// Client-side look of the docks:
// - the reboot reveal (bible 6.6, timeline in shared/fleet/rebootLook): the wreck settles onto the
//   pad (DockFlight), then the bot's parts fly in from above and around and click together, the
//   eyes light with a burst of the rarity colour, and the name card comes up and holds; the bot
//   is hidden from the moment it appears until its parts fly in;
// - idle breathing (±0.15 stud bob, 2-3 s period, offset per bot) for docks within
//   dock.idleRadiusStuds of the camera, moved with Workspace:BulkMoveTo; dock.liteIdleHz in Lite;
// - beyond that radius the dock's bots stay as they are, standing still, with no rarity extras
//   (a far bot keeps no light, pulse or pulse budget slot). Far bots are never hidden or swapped
//   for a stand-in block: a far dock looks like the same dock, only still;
// - the rarity extras (Epic shell, Legendary pulse and light), redone when Lite mode changes;
// - slice 6: the mutation look (tints, shell, aura particles, light, arc) the same way, after the
//   rarity look and within the same object, particle and pulse budgets (MutationLook.ts), and also
//   taken off while a dock is far.
// The name card shows over other players' bots; the owner sees the reveal card instead.
// All of this is local to this client; the server's parts never move.
import { Players, RunService, TweenService, Workspace } from "@rbxts/services";
import { isModelId, isRarityId, modelOf, rarityOf } from "shared/collection/catalog";
import { PulseBudget } from "shared/collection/looks";
import { DOCK } from "shared/content/generated";
import {
	BOT_ATTR,
	DOCKS_FOLDER,
	PART_REVEAL_ATTR,
	PART_SLOT_ATTR,
	PLOT_BOTS_FOLDER,
	PLOT_DECK,
	PLOT_ATTR,
} from "shared/fleet/contract";
import { DIM_EYE_HEX } from "@haulbeam/primitive-bot-grammar";
import { glowSafeHex } from "shared/art/style";
import { REBOOT_TIMELINE, REVEAL_FRESH_SECONDS, partStartAt } from "shared/fleet/rebootLook";
import { COLORS, uiFont } from "../ui/theme";
import { LiteMode } from "./LiteMode";
import { applyMutationLook } from "./MutationLook";
import { AppliedLook, applyRarityLook } from "./RarityLook";

const BOB_STUDS = 0.15;
const NEAR_CHECK_SECONDS = 0.5;

interface IdleBot {
	readonly model: Model;
	/** The plot the bot stands on (its looks are dropped when the plot streams out). */
	readonly plot: Model;
	/** The bot's own parts first (ownParts of them), then any rarity shell copies. */
	readonly parts: Array<BasePart>;
	readonly base: Array<CFrame>;
	readonly ownParts: number;
	look: AppliedLook;
	readonly period: number;
	readonly phase: number;
	revealing: boolean;
	/** True while the bot's dock is beyond dock.idleRadiusStuds: still, with no rarity extras. */
	far: boolean;
}

const NO_LOOK: AppliedLook = { shells: [], remove: () => undefined };

function botParts(model: Model): Array<BasePart> {
	const out = new Array<BasePart>();
	for (const d of model.GetDescendants()) if (d.IsA("BasePart")) out.push(d);
	return out;
}

/** Longest wait for a bot's late parts before tracking it with what has arrived. */
const PARTS_WAIT_SECONDS = 5;

/** Waits until the bot has the BaseParts the server built it with (BOT_ATTR.partCount). */
function waitForParts(model: Model): void {
	const want = model.GetAttribute(BOT_ATTR.partCount);
	if (!typeIs(want, "number")) return;
	const deadline = os.clock() + PARTS_WAIT_SECONDS;
	while (botParts(model).size() < want && os.clock() < deadline && model.Parent !== undefined) task.wait();
}

/** A stable 0..1 number from a string, so each bot bobs out of step with the others. */
function unitHash(s: string): number {
	let h = 7;
	for (let i = 1; i <= s.size(); i++) h = (h * 31 + string.byte(s, i)[0]) % 100003;
	return h / 100003;
}

function setHidden(parts: ReadonlyArray<BasePart>, hidden: boolean): void {
	for (const p of parts) p.LocalTransparencyModifier = hidden ? 1 : 0;
}

function nameCard(model: Model): void {
	const rarity = model.GetAttribute(BOT_ATTR.rarity);
	const modelId = model.GetAttribute(BOT_ATTR.model);
	if (!isRarityId(rarity) || !isModelId(modelId) || !model.PrimaryPart) return;
	const r = rarityOf(rarity);
	const row = modelOf(modelId);
	const gui = new Instance("BillboardGui");
	gui.Name = "RebootCard";
	gui.Size = UDim2.fromOffset(320, 52);
	gui.StudsOffsetWorldSpace = new Vector3(0, 3.6, 0);
	gui.AlwaysOnTop = true;
	gui.LightInfluence = 0;
	const label = new Instance("TextLabel");
	label.Size = UDim2.fromScale(1, 1);
	label.Position = UDim2.fromScale(0, 0.4);
	label.BackgroundTransparency = 1;
	label.Text = `${row.displayName} · ${r.displayName}`;
	label.TextColor3 = Color3.fromHex(r.colorHex);
	label.FontFace = uiFont(Enum.FontWeight.Bold);
	label.TextSize = 28;
	label.TextTransparency = 1;
	const stroke = new Instance("UIStroke");
	stroke.Color = COLORS.textOnAccent;
	stroke.Thickness = 2;
	stroke.Parent = label;
	label.Parent = gui;
	gui.Adornee = model.PrimaryPart;
	gui.Parent = model.PrimaryPart;
	const info = new TweenInfo(0.22, Enum.EasingStyle.Quart, Enum.EasingDirection.Out);
	TweenService.Create(label, info, { Position: UDim2.fromScale(0, 0), TextTransparency: 0 }).Play();
	task.delay(REBOOT_TIMELINE.cardHold, () => gui.Destroy());
}

/** True when the bot sits on the local player's own dock (they get the reveal card instead). */
function onOwnDock(model: Model): boolean {
	const plot = model.FindFirstAncestorWhichIsA("Model");
	return plot !== undefined && plot.GetAttribute(PLOT_ATTR.owner) === Players.LocalPlayer.UserId;
}

/** Takes a bot's rarity extras off (shells, light, pulse and its budget slot). */
function dropLook(bot: IdleBot): void {
	bot.look.remove();
	while (bot.parts.size() > bot.ownParts) {
		bot.parts.pop();
		bot.base.pop();
	}
	bot.look = NO_LOOK;
}

/** Drops a bot's rarity extras and adds them again for the current Lite mode (not while far). */
function redoLook(bot: IdleBot, lite: boolean, budget: PulseBudget): void {
	dropLook(bot);
	if (bot.far) return;
	const rarity = applyRarityLook(bot.model, bot.parts, lite, budget);
	const mutation = applyMutationLook(bot.model, bot.parts, lite, budget, rarity.shells.size());
	bot.look = {
		shells: [...rarity.shells, ...mutation.shells],
		remove: () => {
			// The mutation look first: it puts back the paint it tinted.
			mutation.remove();
			rarity.remove();
		},
	};
	for (const s of bot.look.shells) {
		bot.parts.push(s.part);
		bot.base.push(bot.base[s.sourceIndex]);
		s.part.CFrame = bot.parts[s.sourceIndex].CFrame;
	}
}

/** The server time of the bot's reboot when that was moments ago (its reveal is still to play). */
function freshReboot(model: Model): number | undefined {
	const at = model.GetAttribute(BOT_ATTR.rebootAt);
	if (!typeIs(at, "number") || at <= 0) return undefined;
	return Workspace.GetServerTimeNow() - at < REVEAL_FRESH_SECONDS ? at : undefined;
}

/** The burst when the eyes light: a sphere of the rarity colour that swells and fades, and a light flash. */
function burst(model: Model, lite: boolean): void {
	const rarity = model.GetAttribute(BOT_ATTR.rarity);
	const hex = isRarityId(rarity) ? glowSafeHex(rarityOf(rarity).colorHex) : "#3FF0FF";
	const colour = Color3.fromHex(hex);
	const [cf, size] = model.GetBoundingBox();
	const reach = math.max(size.X, size.Y, size.Z);
	const t = REBOOT_TIMELINE;
	const info = new TweenInfo(t.burst, Enum.EasingStyle.Quad, Enum.EasingDirection.Out);
	const ball = new Instance("Part");
	ball.Name = "RebootBurst";
	ball.Shape = Enum.PartType.Ball;
	ball.Anchored = true;
	ball.CanCollide = false;
	ball.CanQuery = false;
	ball.CanTouch = false;
	ball.CastShadow = false;
	ball.Material = Enum.Material.Neon;
	ball.Color = colour;
	ball.Transparency = 0.45;
	ball.Size = Vector3.one.mul(reach * 0.6);
	ball.CFrame = cf;
	ball.Parent = Workspace;
	TweenService.Create(ball, info, { Size: Vector3.one.mul(reach * 2.4), Transparency: 1 }).Play();
	task.delay(t.burst + 0.05, () => ball.Destroy());
	if (lite || !model.PrimaryPart) return;
	const light = new Instance("PointLight");
	light.Name = "RebootFlash";
	light.Color = colour;
	light.Brightness = 3;
	light.Range = math.max(10, reach * 3);
	light.Shadows = false;
	light.Parent = model.PrimaryPart;
	TweenService.Create(light, info, { Brightness: 0 }).Play();
	task.delay(t.burst + 0.05, () => light.Destroy());
}

/**
 * The reboot reveal for a bot that just docked, timed from its reboot (server time `at`): hidden
 * while the wreck settles, then each part flies in from above and out from the bot's middle and
 * clicks into place in reveal order, the eyes light with a burst, and the name card comes up.
 */
function reveal(bot: IdleBot, at: number, lite: boolean, onDone: () => void): void {
	bot.revealing = true;
	const t = REBOOT_TIMELINE;
	const parts = bot.parts;
	const orders = parts.map((p) => {
		const o = p.GetAttribute(PART_REVEAL_ATTR);
		return typeIs(o, "number") ? o : 0;
	});
	const eyes = parts.filter((p) => p.GetAttribute(PART_SLOT_ATTR) === "glow");
	// Orders are counted from the lowest body part's (trim is 1, not 0), so the first part moves
	// at assembleAt, as the wreck starts to fade.
	let minOrder = math.huge;
	let maxOrder = 0;
	parts.forEach((p, i) => {
		if (p.GetAttribute(PART_SLOT_ATTR) === "glow") return;
		minOrder = math.min(minOrder, orders[i]);
		maxOrder = math.max(maxOrder, orders[i]);
	});
	if (minOrder === math.huge) minOrder = 0;
	setHidden(parts, true);
	const eyeColors = eyes.map((e) => e.Color);
	for (const e of eyes) e.Color = Color3.fromHex(DIM_EYE_HEX);
	// Seconds from now until a moment of the timeline (now if it has passed).
	const after = (moment: number) => math.max(0, at + moment - Workspace.GetServerTimeNow());
	const middle = bot.model.GetBoundingBox()[0].Position;

	parts.forEach((p, i) => {
		if (p.GetAttribute(PART_SLOT_ATTR) === "glow") return;
		task.delay(after(partStartAt(orders[i] - minOrder, maxOrder - minOrder)), () => {
			if (!p.Parent) return;
			const target = bot.base[i];
			const out = target.Position.sub(middle).mul(new Vector3(1, 0, 1));
			const spread = out.Magnitude > 0.05 ? out.Unit.mul(t.partSpread) : Vector3.zero;
			p.CFrame = target.add(spread).add(new Vector3(0, t.partRise, 0));
			p.LocalTransparencyModifier = 0;
			TweenService.Create(p, new TweenInfo(t.partMove, Enum.EasingStyle.Back, Enum.EasingDirection.Out), {
				CFrame: target,
			}).Play();
		});
	});
	// The eyes show dim once the body is together, then light with the burst.
	task.delay(after(t.assembleAt + t.assembleSpan + t.partMove), () => setHidden(eyes, false));
	task.delay(after(t.eyesAt), () => {
		setHidden(eyes, false);
		eyes.forEach((e, i) => {
			if (!e.Parent) return;
			e.Color = eyeColors[i];
			const size = e.Size;
			e.Size = size.mul(t.eyePop);
			TweenService.Create(e, new TweenInfo(0.25, Enum.EasingStyle.Back, Enum.EasingDirection.Out), { Size: size }).Play();
		});
		if (bot.model.Parent) burst(bot.model, lite);
	});
	task.delay(after(t.cardAt), () => {
		if (!onOwnDock(bot.model)) nameCard(bot.model);
	});
	task.delay(after(t.cardAt + 0.2), () => {
		bot.revealing = false;
		onDone();
	});
}

export function startFleetView(lite: LiteMode): void {
	const bots = new Map<Model, IdleBot>();
	const plots = new Set<Model>();
	// Near docks breathe and wear their rarity extras; far docks keep their bots, still and plain.
	const near = new Set<Model>();
	const budget = new PulseBudget();
	lite.onChange((isLite) => {
		// A bot mid-reveal gets its look when the reveal ends (with the Lite mode of that moment).
		for (const [, bot] of bots) if (!bot.revealing) redoLook(bot, isLite, budget);
	});

	const track = (model: Model, plot: Model) => {
		if (bots.has(model) || !plots.has(plot)) return;
		const parts = botParts(model);
		const uid = model.GetAttribute(BOT_ATTR.uid);
		const h = unitHash(typeIs(uid, "string") ? uid : model.Name);
		const bot: IdleBot = {
			model,
			plot,
			parts,
			base: parts.map((p) => p.CFrame),
			ownParts: parts.size(),
			look: NO_LOOK,
			period: 2 + h,
			phase: h * math.pi * 2,
			revealing: false,
			far: false,
		};
		bots.set(model, bot);
		const at = freshReboot(model);
		if (at !== undefined) {
			// The rarity look (shell, pulse, light) comes on once the bot has rebooted.
			reveal(bot, at, lite.isLite(), () => {
				if (bots.get(model) === bot) redoLook(bot, lite.isLite(), budget);
			});
		} else {
			// Shown as it is; undo the hiding of a reboot that went stale while its parts streamed in.
			for (const p of parts) if (p.LocalTransparencyModifier === 1) p.LocalTransparencyModifier = 0;
			redoLook(bot, lite.isLite(), budget);
		}
	};

	/** Each watched plot's connections, disconnected when the plot goes. */
	const plotConns = new Map<Model, Array<RBXScriptConnection>>();

	/**
	 * A plot that streamed out (an Atomic model leaves as one piece, so its bots folder never sees
	 * a ChildRemoved) or was destroyed: its bots' looks come off once each (giving back their pulse
	 * budget slots), they and the plot are forgotten, and its connections are cut. When the plot
	 * streams back in it is watched again from scratch.
	 */
	const forgetPlot = (plot: Model) => {
		if (!plots.has(plot)) return;
		plots.delete(plot);
		near.delete(plot);
		for (const c of plotConns.get(plot) ?? []) c.Disconnect();
		plotConns.delete(plot);
		const gone = new Array<IdleBot>();
		for (const [, bot] of bots) if (bot.plot === plot) gone.push(bot);
		for (const bot of gone) {
			bots.delete(bot.model);
			dropLook(bot);
		}
	};

	const watchPlot = (plot: Instance) => {
		if (!plot.IsA("Model") || plots.has(plot)) return;
		plots.add(plot);
		const conns = new Array<RBXScriptConnection>();
		plotConns.set(plot, conns);
		conns.push(plot.Destroying.Connect(() => forgetPlot(plot)));
		const folder = plot.WaitForChild(PLOT_BOTS_FOLDER, 10);
		// The plot may have streamed out while this waited.
		if (!folder || !plots.has(plot)) return;
		const add = (child: Instance) => {
			if (!child.IsA("Model")) return;
			// Parts stream in with the model; wait for the first one, then for all of them (the
			// server's PartCount), before reading the part list the looks, reveal and bob use. A bot
			// that just rebooted stays hidden meanwhile, so it never shows before the wreck settles.
			const hiding = freshReboot(child) !== undefined;
			let hide: RBXScriptConnection | undefined;
			if (hiding) {
				for (const d of child.GetDescendants()) if (d.IsA("BasePart")) d.LocalTransparencyModifier = 1;
				hide = child.DescendantAdded.Connect((d) => {
					if (d.IsA("BasePart")) d.LocalTransparencyModifier = 1;
				});
			}
			task.spawn(() => {
				if (child.PrimaryPart === undefined) child.GetPropertyChangedSignal("PrimaryPart").Wait();
				waitForParts(child);
				hide?.Disconnect();
				if (child.Parent === folder && plot.Parent !== undefined) track(child, plot);
			});
		};
		folder.GetChildren().forEach(add);
		conns.push(folder.ChildAdded.Connect(add));
		conns.push(
			folder.ChildRemoved.Connect((child) => {
				if (!child.IsA("Model")) return;
				const bot = bots.get(child);
				if (!bot) return;
				bots.delete(child);
				dropLook(bot);
			}),
		);
	};

	task.spawn(() => {
		const root = Workspace.WaitForChild(DOCKS_FOLDER);
		root.GetChildren().forEach((p) => task.spawn(watchPlot, p));
		root.ChildAdded.Connect((p) => task.spawn(watchPlot, p));
		root.ChildRemoved.Connect((p) => {
			if (p.IsA("Model")) forgetPlot(p);
		});
	});
	const studio = RunService.IsStudio();
	task.spawn(() => {
		for (;;) {
			const camera = Workspace.CurrentCamera;
			if (camera) {
				const eye = camera.CFrame.Position;
				for (const plot of plots) {
					const deck = plot.FindFirstChild(PLOT_DECK);
					if (!deck || !deck.IsA("BasePart")) continue;
					const isNear = deck.Position.sub(eye).Magnitude <= DOCK.idleRadiusStuds;
					if (isNear) near.add(plot);
					else near.delete(plot);
					for (const [model, bot] of bots) {
						if (!model.IsDescendantOf(plot) || bot.revealing) continue;
						if (bot.far === isNear) {
							// The extras come off when the dock goes far and back on when it comes near.
							bot.far = !isNear;
							if (bot.far) {
								dropLook(bot);
								// Back to the resting pose, so a far bot does not freeze mid-bob.
								Workspace.BulkMoveTo(bot.parts, bot.base, Enum.BulkMoveMode.FireCFrameChanged);
							} else {
								redoLook(bot, lite.isLite(), budget);
							}
						}
					}
				}
			}
			if (studio) {
				// Play tests read these (local only, never replicated): the pulse slots in use and the
				// plots and bots tracked, which must not grow as plots stream out and back in.
				Players.LocalPlayer.SetAttribute("FleetPulseInUse", budget.inUse());
				Players.LocalPlayer.SetAttribute("FleetPlotsTracked", plots.size());
				Players.LocalPlayer.SetAttribute("FleetBotsTracked", bots.size());
			}
			task.wait(NEAR_CHECK_SECONDS);
		}
	});

	// Idle breathing for near bots.
	let sinceLast = 0;
	RunService.RenderStepped.Connect((dt) => {
		sinceLast += dt;
		if (lite.isLite() && sinceLast < 1 / DOCK.liteIdleHz) return;
		sinceLast = 0;
		const now = os.clock();
		const parts = new Array<BasePart>();
		const cframes = new Array<CFrame>();
		for (const [model, bot] of bots) {
			if (bot.revealing || !model.Parent) continue;
			const plot = model.FindFirstAncestorWhichIsA("Model");
			if (!plot || !near.has(plot)) continue;
			const lift = new Vector3(0, BOB_STUDS * math.sin((now * 2 * math.pi) / bot.period + bot.phase), 0);
			bot.parts.forEach((p, i) => {
				parts.push(p);
				cframes.push(bot.base[i].add(lift));
			});
		}
		if (parts.size() > 0) Workspace.BulkMoveTo(parts, cframes, Enum.BulkMoveMode.FireCFrameChanged);
	});
}
