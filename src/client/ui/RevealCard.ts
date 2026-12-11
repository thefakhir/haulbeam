// Reveal card (slice 4): the name card that slides up when a wreck reboots into a bot.
// Takes a resolved RevealCardView (shared/collection/reveal) as props; it reads no remotes and
// no content itself, so it can be mounted by whatever owns the reveal flow (client/collectionClient.ts).
// Look per bible 6.5: 3 px stroke in the rarity colour, 12% tint fading up from the bottom, a
// corner tab with the tier letter, brackets and glow by tier. Motion per bible 6.6: the card
// slides up 220 ms after the bot's eyes light (the caller decides when to mount it).
// Sized to read on a phone (shared/fleet/rebootLook REVEAL_CARD): 420 x 168 with a 30 px name,
// scaled down only on a viewport too narrow for it, and held 5 s.
import { TweenService, Workspace } from "@rbxts/services";
import type { RevealCardView } from "shared/collection/reveal";
import { REBOOT_TIMELINE, REVEAL_CARD, revealCardScale } from "shared/fleet/rebootLook";
import { CardTheme, DEFAULT_CARD_THEME } from "./collectionTheme";

const WIDTH = REVEAL_CARD.width;
const HEIGHT = REVEAL_CARD.height;
const STROKE = 3;
const BRACKET = 16;
const RISE_PX = 28;
/** How long the card stays before it fades, unless dismissed sooner. */
const HOLD_SECONDS = REBOOT_TIMELINE.cardHold;

export interface RevealCardProps {
	readonly view: RevealCardView;
	readonly theme?: CardTheme;
	/** Optional slot for a bot portrait (a ViewportFrame from slice 7's Registry cache). */
	readonly portrait?: (slot: Frame) => void;
	/** Seconds on screen; defaults to REBOOT_TIMELINE.cardHold. 0 keeps it until destroy(). */
	readonly holdSeconds?: number;
	readonly onClosed?: () => void;
}

export interface RevealCard {
	readonly frame: Frame;
	readonly destroy: () => void;
}

function label(parent: Instance, text: string, theme: CardTheme, size: number, weight: Enum.FontWeight): TextLabel {
	const l = new Instance("TextLabel");
	l.BackgroundTransparency = 1;
	l.Text = text;
	l.TextColor3 = theme.text;
	l.FontFace = theme.font(weight);
	l.TextSize = size;
	l.TextXAlignment = Enum.TextXAlignment.Left;
	l.Parent = parent;
	return l;
}

function bracket(parent: Frame, color: Color3, corner: number): void {
	// One L-shaped bracket from two thin frames, at corner 0..3 (TL, TR, BR, BL).
	const right = corner === 1 || corner === 2;
	const bottom = corner === 2 || corner === 3;
	const anchor = new Vector2(right ? 1 : 0, bottom ? 1 : 0);
	const pos = new UDim2(right ? 1 : 0, right ? 4 : -4, bottom ? 1 : 0, bottom ? 4 : -4);
	for (const [w, h] of [
		[BRACKET, STROKE],
		[STROKE, BRACKET],
	]) {
		const bar = new Instance("Frame");
		bar.Name = "Bracket";
		bar.AnchorPoint = anchor;
		bar.Position = pos;
		bar.Size = UDim2.fromOffset(w, h);
		bar.BackgroundColor3 = color;
		bar.BorderSizePixel = 0;
		bar.Parent = parent;
	}
}

export function createRevealCard(parent: Instance, props: RevealCardProps): RevealCard {
	const theme = props.theme ?? DEFAULT_CARD_THEME;
	const view = props.view;
	const rarity = Color3.fromHex(view.rarityColorHex);

	const frame = new Instance("Frame");
	frame.Name = "RevealCard";
	frame.AnchorPoint = new Vector2(0.5, 1);
	frame.Position = new UDim2(0.5, 0, 0.82, RISE_PX);
	frame.Size = UDim2.fromOffset(WIDTH, HEIGHT);
	frame.BackgroundColor3 = theme.glass;
	frame.BackgroundTransparency = 1;
	frame.BorderSizePixel = 0;

	// Full size wherever it fits; smaller only on a narrow viewport (kept up to date on resize).
	const scale = new Instance("UIScale");
	const camera = Workspace.CurrentCamera;
	const fit = () => (scale.Scale = revealCardScale(camera?.ViewportSize.X ?? 1280));
	fit();
	scale.Parent = frame;
	const resize = camera?.GetPropertyChangedSignal("ViewportSize").Connect(fit);

	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(0, 12);
	corner.Parent = frame;

	const stroke = new Instance("UIStroke");
	stroke.ApplyStrokeMode = Enum.ApplyStrokeMode.Border;
	stroke.Color = rarity;
	stroke.Thickness = view.look.doubleStroke ? STROKE * 2 : STROKE;
	stroke.Transparency = 1;
	stroke.Parent = frame;

	// 12% tint of the rarity colour, fading up from the bottom.
	const tint = new Instance("Frame");
	tint.Name = "Tint";
	tint.Size = UDim2.fromScale(1, 1);
	tint.BackgroundColor3 = rarity;
	tint.BackgroundTransparency = 0.88;
	tint.BorderSizePixel = 0;
	tint.Parent = frame;
	const tintCorner = corner.Clone();
	tintCorner.Parent = tint;
	const fade = new Instance("UIGradient");
	fade.Rotation = -90;
	fade.Transparency = new NumberSequence(0, 1);
	fade.Parent = tint;

	for (let i = 0; i < view.look.frameBrackets; i++) bracket(frame, rarity, i);

	// Corner tab with the tier letter.
	const tab = new Instance("TextLabel");
	tab.Name = "TierTab";
	tab.AnchorPoint = new Vector2(1, 0);
	tab.Position = new UDim2(1, -8, 0, 8);
	tab.Size = UDim2.fromOffset(34, 34);
	tab.BackgroundColor3 = rarity;
	tab.BorderSizePixel = 0;
	tab.Text = view.rarityLetter;
	tab.TextColor3 = theme.textOnAccent;
	tab.FontFace = theme.font(Enum.FontWeight.Heavy);
	tab.TextSize = 22;
	tab.Parent = frame;
	const tabCorner = new Instance("UICorner");
	tabCorner.CornerRadius = new UDim(0, 6);
	tabCorner.Parent = tab;

	const portrait = new Instance("Frame");
	portrait.Name = "Portrait";
	portrait.Position = UDim2.fromOffset(12, 12);
	portrait.Size = UDim2.fromOffset(HEIGHT - 24, HEIGHT - 24);
	portrait.BackgroundTransparency = 1;
	portrait.Parent = frame;
	props.portrait?.(portrait);

	const textLeft = HEIGHT - 4;
	const title = label(frame, view.title, theme, 30, Enum.FontWeight.Bold);
	title.Name = "Title";
	title.Position = UDim2.fromOffset(textLeft, 16);
	title.Size = new UDim2(1, -textLeft - 52, 0, 36);
	title.TextTruncate = Enum.TextTruncate.AtEnd;

	const subtitle = label(frame, view.subtitle, theme, 20, Enum.FontWeight.SemiBold);
	subtitle.Name = "Subtitle";
	subtitle.Position = UDim2.fromOffset(textLeft, 56);
	subtitle.Size = new UDim2(1, -textLeft - 12, 0, 24);
	subtitle.TextColor3 = rarity;

	const family = label(frame, view.familyName, theme, 17, Enum.FontWeight.Regular);
	family.Name = "Family";
	family.Position = UDim2.fromOffset(textLeft, 84);
	family.Size = new UDim2(1, -textLeft - 12, 0, 22);
	family.TextTransparency = 0.25;

	const rate = label(frame, view.rateText, theme, 22, Enum.FontWeight.Bold);
	rate.Name = "Rate";
	rate.Position = UDim2.fromOffset(textLeft, 116);
	rate.Size = new UDim2(1, -textLeft - 12, 0, 28);
	rate.TextColor3 = theme.scrap;

	if (view.isNew) {
		const badge = label(frame, "NEW", theme, 17, Enum.FontWeight.Heavy);
		badge.Name = "NewBadge";
		badge.AnchorPoint = new Vector2(1, 1);
		badge.Position = new UDim2(1, -12, 1, -12);
		badge.Size = UDim2.fromOffset(56, 22);
		badge.TextXAlignment = Enum.TextXAlignment.Right;
		badge.TextColor3 = theme.accent;
	}

	frame.Parent = parent;

	// Slide up and fade in (bible 6.6 standard ease, 220 ms).
	const ease = new TweenInfo(theme.motionStandard, Enum.EasingStyle.Cubic, Enum.EasingDirection.Out);
	TweenService.Create(frame, ease, {
		Position: new UDim2(0.5, 0, 0.82, 0),
		BackgroundTransparency: theme.glassTransparency,
	}).Play();
	TweenService.Create(stroke, ease, { Transparency: 0 }).Play();

	let closed = false;
	const destroy = () => {
		if (closed) return;
		closed = true;
		resize?.Disconnect();
		frame.Destroy();
		props.onClosed?.();
	};
	const hold = props.holdSeconds ?? HOLD_SECONDS;
	if (hold > 0) {
		task.delay(hold, () => {
			if (closed) return;
			const out = new TweenInfo(0.15, Enum.EasingStyle.Linear);
			TweenService.Create(frame, out, { BackgroundTransparency: 1 }).Play();
			TweenService.Create(stroke, out, { Transparency: 1 }).Play();
			task.delay(0.16, destroy);
		});
	}
	return { frame, destroy: () => destroy() };
}
