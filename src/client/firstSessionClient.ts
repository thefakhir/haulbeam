// The first session's world UI (slice 8): the airlock's sign and status strip for this player,
// the Decommission threshold banner, and the toast for a share-link join that stayed in the
// normal flow. All draw what the server publishes in player attributes (shared/tutorial/airlock,
// shared/daily/share); nothing here decides. Like the other clients, nothing
// shows before the server marks the player Ready. The guide itself is client/ui/TutorialGuide.
import { Players, Workspace } from "@rbxts/services";
import { ATTR_READY } from "shared/tow/contract";
import { DAILY_WORLD_ATTR } from "shared/daily/contract";
import { todaysBoltMs } from "./net/boltTime";
import {
	AIRLOCK_MODEL,
	AirlockState,
	DECOMMISSION_BANNER,
	FIRST_SESSION_ATTR,
	airlockSign,
	isAirlockState,
} from "shared/tutorial/airlock";
import { SHARE_ATTR, challengeSign, shareJoinText } from "shared/daily/share";
import { LiteMode } from "./controllers/LiteMode";
import { onMenuChange } from "./ui/MenuRail";
import { COLORS, GLASS_TRANSPARENCY, MIN_TEXT_PX, RADIUS, TYPE_SIZE, glassPanel, uiFont } from "./ui/theme";

/** Seconds between looks for the airlock parts (they can stream in and out). */
const REFRESH_SECONDS = 1;
/** Seconds the share-link join toast stays up. */
const JOIN_TOAST_SECONDS = 6;
/** Status strip colours: sealed is hazard amber; unsealed is the success green. */
const SEALED_COLOR = COLORS.warn;
const OPEN_COLOR = COLORS.success;

function text(parent: Instance, name: string, size: number, color: Color3): TextLabel {
	const l = new Instance("TextLabel");
	l.Name = name;
	l.BackgroundTransparency = 1;
	l.TextColor3 = color;
	l.FontFace = uiFont(Enum.FontWeight.Heavy);
	l.TextScaled = true;
	l.TextWrapped = true;
	const limit = new Instance("UITextSizeConstraint");
	limit.MaxTextSize = size;
	limit.MinTextSize = MIN_TEXT_PX;
	limit.Parent = l;
	l.Parent = parent;
	return l;
}

function startAirlockView(gui: ScreenGui, lite: LiteMode): void {
	const player = Players.LocalPlayer;
	// The sign lives in PlayerGui and is adorned to the airlock's Sign part, so the text is per
	// player even though the part is shared.
	const surface = new Instance("SurfaceGui");
	surface.Name = "HaulbeamAirlockSign";
	surface.Face = Enum.NormalId.Front;
	surface.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud;
	surface.PixelsPerStud = 40;
	surface.LightInfluence = 0;
	// Kept over a respawn: a GUI made here (not cloned from StarterGui) is never put back once a
	// respawn clears it, and the sign would stay blank for the rest of the session.
	surface.ResetOnSpawn = false;
	surface.Parent = gui.Parent;
	const title = text(surface, "Title", 64, COLORS.textPrimary);
	title.Size = UDim2.fromScale(1, 0.5);
	const line = text(surface, "Line", 44, COLORS.warn);
	line.Position = UDim2.fromScale(0, 0.5);
	line.Size = UDim2.fromScale(1, 0.5);

	const render = () => {
		const model = Workspace.FindFirstChild(AIRLOCK_MODEL);
		const sign = model?.FindFirstChild("Sign");
		const strip = model?.FindFirstChild("StatusStrip");
		const raw = player.GetAttribute(FIRST_SESSION_ATTR.airlock);
		const state: AirlockState = isAirlockState(raw) ? raw : "sealed";
		const tows = player.GetAttribute(FIRST_SESSION_ATTR.towsDocked);
		// Slice 16b: a share-link joiner's sign shows the friend's time (the server sets it only
		// while this player's contentSharing is allowed and the link is today's).
		const words = challengeSign(airlockSign(state, typeIs(tows, "number") ? tows : 0, todaysBoltMs()), state, player.GetAttribute(SHARE_ATTR.challengeMs));
		// The door's prompt (the server's) shows only while this player's airlock is open.
		const prompt = model?.FindFirstChild("Door")?.FindFirstChild("EnterDerelict");
		if (prompt !== undefined && prompt.IsA("ProximityPrompt")) prompt.Enabled = state === "open";
		surface.Adornee = sign !== undefined && sign.IsA("BasePart") ? sign : undefined;
		title.Text = words.title;
		line.Text = words.line;
		line.TextColor3 = state === "sealed" ? SEALED_COLOR : OPEN_COLOR;
		if (strip !== undefined && strip.IsA("BasePart")) {
			// A local change only: the server never writes these after building the strip.
			strip.Color = state === "sealed" ? SEALED_COLOR : OPEN_COLOR;
			// Lite form: no Neon glow, the same colour.
			strip.Material = lite.isLite() ? Enum.Material.SmoothPlastic : Enum.Material.Neon;
		}
	};
	player.GetAttributeChangedSignal(FIRST_SESSION_ATTR.airlock).Connect(render);
	player.GetAttributeChangedSignal(FIRST_SESSION_ATTR.towsDocked).Connect(render);
	player.GetAttributeChangedSignal(SHARE_ATTR.challengeMs).Connect(render);
	Workspace.GetAttributeChangedSignal(DAILY_WORLD_ATTR.boltMs).Connect(render);
	task.spawn(() => {
		for (;;) {
			render();
			task.wait(REFRESH_SECONDS);
		}
	});
}

function startDecommissionBanner(gui: ScreenGui): void {
	const player = Players.LocalPlayer;
	const banner = glassPanel("DecommissionBanner", gui);
	banner.AnchorPoint = new Vector2(0.5, 0);
	// Below the guide's panel area (which ends at 220 px), clear of the HUD corners.
	banner.Position = new UDim2(0.5, 0, 0, 232);
	banner.Size = UDim2.fromOffset(420, 44);
	banner.Visible = false;
	const l = text(banner, "Text", TYPE_SIZE.body + 2, COLORS.warn);
	l.Size = UDim2.fromScale(1, 1);
	l.Text = DECOMMISSION_BANNER;
	// It steps aside while a menu is open: the menu panels sit over the same part of the screen.
	let menuOpen = false;
	const render = () => {
		banner.Visible = player.GetAttribute(FIRST_SESSION_ATTR.decommissionBanner) === true && !menuOpen;
	};
	player.GetAttributeChangedSignal(FIRST_SESSION_ATTR.decommissionBanner).Connect(render);
	onMenuChange((id) => {
		menuOpen = id !== undefined;
		render();
	});
	render();
}

/**
 * A "Beat my time" join that stayed in the normal flow: one short toast with the server's reason
 * (SHARE_ATTR.joinNotice, shared/daily/share shareJoinText), once per session.
 */
function startShareJoinToast(gui: ScreenGui): void {
	const player = Players.LocalPlayer;
	let shown = false;
	const show = () => {
		const message = shareJoinText(player.GetAttribute(SHARE_ATTR.joinNotice));
		if (shown || message === undefined) return;
		shown = true;
		const f = new Instance("TextLabel");
		f.Name = "ShareJoinToast";
		f.AnchorPoint = new Vector2(0.5, 0);
		f.Position = new UDim2(0.5, 0, 0, 72);
		f.Size = UDim2.fromOffset(420, 44);
		f.BackgroundColor3 = COLORS.glassTint;
		f.BackgroundTransparency = GLASS_TRANSPARENCY;
		f.TextColor3 = COLORS.warn;
		f.FontFace = uiFont(Enum.FontWeight.Bold);
		f.TextSize = 18;
		f.TextWrapped = true;
		f.Text = message;
		const c = new Instance("UICorner");
		c.CornerRadius = new UDim(0, RADIUS.chip);
		c.Parent = f;
		f.Parent = gui;
		task.delay(JOIN_TOAST_SECONDS, () => f.Destroy());
	};
	player.GetAttributeChangedSignal(SHARE_ATTR.joinNotice).Connect(show);
	show();
}

export function startFirstSessionClient(lite: LiteMode): void {
	const player = Players.LocalPlayer;
	task.spawn(() => {
		while (player.GetAttribute(ATTR_READY) !== true) player.GetAttributeChangedSignal(ATTR_READY).Wait();
		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamFirstSessionHud";
		gui.ResetOnSpawn = false;
		gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
		gui.Parent = player.WaitForChild("PlayerGui");
		startAirlockView(gui, lite);
		startDecommissionBanner(gui);
		startShareJoinToast(gui);
	});
}
