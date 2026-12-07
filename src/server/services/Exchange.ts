// Broker Unit KZ-4 and its exchange stall on the server (slice 10).
// - The stall: built on the Dock Ring deck at boot from the primitive fallbacks, and again with
//   the uploaded meshes once the art has loaded. The ProximityPrompt sits on its own invisible
//   anchor part, which is never rebuilt, so a client's prompt connection survives the swap.
// - Play time: every few seconds each loaded player's playSeconds grows; KZ-4 trades from 15
//   minutes. The time left and the exchange.enabled flag are published as player attributes.
// - Sell("order", uid, index, slot) and Sell("salvage", uid): the rules are shared/exchange/service;
//   this file checks the flag and that the character stands at KZ-4, runs them under the
//   economy mutex (RemoteGuard), refreshes the dock, logs the economy source and answers.
// - ExchangeView(): sends the player their board (ExchangeState).
import { Players, Workspace } from "@rbxts/services";
import {
	EXCHANGE_ATTR,
	EXCHANGE_PROMPT_ANCHOR,
	EXCHANGE_PROMPT_RANGE,
	EXCHANGE_RESULT_EVENT,
	EXCHANGE_STALL,
	EXCHANGE_STALL_FACES,
	EXCHANGE_STALL_POSITION,
	EXCHANGE_STATE_EVENT,
	KZ4_MODEL,
	PROMPT_FORWARD_STUDS,
	PROMPT_HEIGHT_STUDS,
	SellRequest,
	TICKER_ATTR,
	distanceToStall,
} from "shared/exchange/contract";
import { EXCHANGE } from "shared/content/generatedExchange";
import { ExchangeContext, SellOutcome, addPlayTime, buildView, fillOrder, salvage, unlockInSeconds } from "shared/exchange/service";
import { Bot } from "shared/profile/schema";
import { ExchangeView, Sell } from "shared/net/remotes";
import { TICKER_PART } from "@haulbeam/primitive-bot-grammar";
import { serverClock } from "../serverClock";
import { logEconomySource } from "./Analytics";
import { EXCHANGE_STALL_ASSET, KZ4_ASSET, cloneTemplate } from "./BotBuilder";
import * as Fleet from "./Fleet";
import { flag } from "./Flags";
import * as Profile from "./Profile";
import { onClientRemote, remoteEvent } from "./RemoteGuard";
import { ART_HITBOX_GROUP } from "./World";

/** Seconds between play-time steps. */
const PLAY_TICK_SECONDS = 5;
/** KZ-4 stands behind the counter, this far toward the back of the stall. */
const KZ4_BEHIND_COUNTER = 1.2;
/** The prompt anchor stands in front of the counter, at chest height (promptAnchorPosition). */
const PROMPT_OFFSET = new CFrame(0, PROMPT_HEIGHT_STUDS, -PROMPT_FORWARD_STUDS);
/** Mesh parts that make up the ticker visor (art/out names) and the fallbacks' ticker part. */
const TICKER_PARTS = new Set<string>(["glow_eyes", "glow_ticker", TICKER_PART]);

function enabled(): boolean {
	return flag("exchange.enabled");
}

function stallFrame(): CFrame {
	const p = EXCHANGE_STALL_POSITION;
	const f = EXCHANGE_STALL_FACES;
	// LookVector (-Z, the counter's front) points at the spawn, level with the deck.
	return CFrame.lookAt(new Vector3(p.x, p.y, p.z), new Vector3(f.x, p.y, f.z));
}

function tagTicker(model: Model): void {
	for (const d of model.GetDescendants()) {
		if (d.IsA("BasePart") && TICKER_PARTS.has(d.Name)) d.SetAttribute(TICKER_ATTR, true);
	}
}

function container(): Model {
	const existing = Workspace.FindFirstChild(EXCHANGE_STALL);
	if (existing !== undefined && existing.IsA("Model")) return existing;
	const m = new Instance("Model");
	m.Name = EXCHANGE_STALL;
	// Small and near the spawn: always streamed in, so the prompt and the ticker are found.
	m.ModelStreamingMode = Enum.ModelStreamingMode.Persistent;
	m.Parent = Workspace;
	return m;
}

let prompt: ProximityPrompt | undefined;

/** The invisible anchor with the ProximityPrompt and a collidable box over the counter. Built once. */
function buildFixed(root: Model): void {
	const frame = stallFrame();
	const anchor = new Instance("Part");
	anchor.Name = EXCHANGE_PROMPT_ANCHOR;
	anchor.Size = new Vector3(1, 1, 1);
	anchor.Transparency = 1;
	anchor.Anchored = true;
	anchor.CanCollide = false;
	anchor.CanQuery = false;
	anchor.CanTouch = false;
	anchor.CFrame = frame.mul(PROMPT_OFFSET);
	anchor.Parent = root;
	const p = new Instance("ProximityPrompt");
	p.ActionText = "Trade";
	p.ObjectText = "KZ-4 Exchange";
	p.KeyboardKeyCode = Enum.KeyCode.G;
	p.HoldDuration = 0;
	// Short, so it does not show at the spawn; the server checks its own range (tradeRangeStuds).
	p.MaxActivationDistance = EXCHANGE_PROMPT_RANGE;
	p.RequiresLineOfSight = false;
	p.Enabled = enabled();
	p.Parent = anchor;
	prompt = p;

	// Art never collides (AssetLoader); this box keeps characters out of the stall.
	const box = new Instance("Part");
	box.Name = "Hitbox";
	box.Size = new Vector3(7, 3, 6.4);
	box.CFrame = frame.mul(new CFrame(0, 1.5, 0));
	box.Transparency = 1;
	box.Anchored = true;
	box.CanCollide = true;
	box.CanQuery = false;
	box.CanTouch = false;
	box.CastShadow = false;
	box.CollisionGroup = ART_HITBOX_GROUP;
	box.Parent = root;
}

/**
 * Builds (or rebuilds) the stall and KZ-4 from the best template there is: the uploaded meshes
 * once AssetLoader has them, the primitive fallbacks before. Safe to call more than once.
 */
export function buildStall(): Model {
	const root = container();
	if (root.FindFirstChild(EXCHANGE_PROMPT_ANCHOR) === undefined) buildFixed(root);
	root.FindFirstChild("Stall")?.Destroy();
	root.FindFirstChild(KZ4_MODEL)?.Destroy();
	const frame = stallFrame();

	const stall = cloneTemplate(EXCHANGE_STALL_ASSET);
	stall.model.Name = "Stall";
	stall.model.SetAttribute("TemplateSource", stall.source);
	stall.model.PivotTo(frame);
	tagTicker(stall.model);
	stall.model.Parent = root;

	const kz4 = cloneTemplate(KZ4_ASSET);
	kz4.model.Name = KZ4_MODEL;
	kz4.model.SetAttribute("TemplateSource", kz4.source);
	kz4.model.PivotTo(frame.mul(new CFrame(0, 0, KZ4_BEHIND_COUNTER)));
	tagTicker(kz4.model);
	kz4.model.Parent = root;
	return root;
}

/**
 * What happens when an order for a rare request is filled: the sold bot counts for the Registry.
 * The Registry slice sets this (setRegistryCredit). Until then no order shows or gives Registry
 * credit (ExchangeContext.registry is false).
 */
let registryCredit: ((player: Player, bot: Bot) => void) | undefined;

export function setRegistryCredit(handler: (player: Player, bot: Bot) => void): void {
	registryCredit = handler;
}

function ctxNow(): ExchangeContext {
	return { t: os.time(), enabled: enabled(), registry: registryCredit !== undefined };
}

function characterPosition(player: Player): Vector3 | undefined {
	const root = player.Character?.FindFirstChild("HumanoidRootPart");
	return root !== undefined && root.IsA("BasePart") ? root.Position : undefined;
}

function atStall(player: Player): boolean {
	const p = characterPosition(player);
	return p !== undefined && distanceToStall({ x: p.X, y: p.Y, z: p.Z }) <= EXCHANGE.tradeRangeStuds;
}

/** Sends the player their board. */
export function sendView(player: Player): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	remoteEvent(EXCHANGE_STATE_EVENT)?.FireClient(player, buildView(session.data(), ctxNow()));
}

function reply(player: Player, kind: SellRequest["kind"], ok: boolean, reason: string, scrap: number, model: string): void {
	remoteEvent(EXCHANGE_RESULT_EVENT)?.FireClient(player, kind, ok, reason, scrap, model);
}

function handleSell(player: Player, request: SellRequest): void {
	const session = Profile.sessionOf(player);
	if (!session) return;
	if (!atStall(player)) {
		reply(player, request.kind, false, "too_far", 0, "");
		sendView(player);
		return;
	}
	const data = session.data();
	const ctx = ctxNow();
	const outcome: SellOutcome =
		request.kind === "order" ? fillOrder(data, request.slot, request.orderIndex, request.uid, ctx) : salvage(data, request.uid, ctx);
	if (!outcome.ok) {
		reply(player, request.kind, false, outcome.reason, 0, "");
		sendView(player);
		return;
	}
	const r = outcome.receipt;
	const source = r.kind === "order" ? "exchange_fill" : "salvage";
	// A sold docked bot frees its pad: a stored bot moves up, and the dock redraws.
	Fleet.onPadsChanged(player);
	logEconomySource(player, source, r.scrap, data.scrap, r.kind === "order" && r.order ? r.order.want.id : r.bot.rarity);
	if (r.registryCredit && registryCredit !== undefined) registryCredit(player, r.bot);
	reply(player, r.kind, true, "", r.scrap, r.bot.model);
	sendView(player);
}

function publish(player: Player): void {
	const session = Profile.sessionOf(player);
	player.SetAttribute(EXCHANGE_ATTR.enabled, enabled());
	if (session) player.SetAttribute(EXCHANGE_ATTR.unlockIn, unlockInSeconds(session.data()));
}

/** userId -> server clock time of the last play-time step. */
const lastStep = new Map<number, number>();

function playTick(): void {
	const now = serverClock.now();
	const on = enabled();
	if (prompt !== undefined && prompt.Enabled !== on) prompt.Enabled = on;
	for (const player of Players.GetPlayers()) {
		const session = Profile.sessionOf(player);
		if (!session) continue;
		const last = lastStep.get(player.UserId);
		lastStep.set(player.UserId, now);
		// The first step only starts the clock: time before the profile loaded does not count.
		if (last !== undefined) addPlayTime(session.data(), now - last);
		publish(player);
	}
}

export function start(): void {
	buildStall();
	onClientRemote(Sell, (player, [request]) => handleSell(player, request));
	onClientRemote(ExchangeView, (player) => sendView(player));
	Players.PlayerRemoving.Connect((player) => lastStep.delete(player.UserId));
	task.spawn(() => {
		for (;;) {
			task.wait(PLAY_TICK_SECONDS);
			const [ok, err] = pcall(playTick);
			if (!ok) warn(`[Haulbeam] exchange tick failed: ${tostring(err)}`);
		}
	});
}
