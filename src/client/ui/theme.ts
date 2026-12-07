// UI theme tokens from the art bible, section 6 (numbers from art/design/palette.json "ui"):
// palette, type with its fallback, glass panels, buttons, spacing and motion. Every screen builds
// from these; nothing else in the UI should hard-code a colour or size.

const hex = (h: string) => Color3.fromHex(h);

/** Bible 2.8 (UI) and 2.3 (beam). */
export const COLORS = {
	bg: hex("#0B0816"),
	surface1: hex("#151027"),
	surface2: hex("#1D1636"),
	surface3: hex("#2A2150"),
	glassTint: hex("#150F2E"),
	stroke: hex("#3A2F6B"),
	strokeHi: hex("#7A6BD0"),
	textPrimary: hex("#F3F0FF"),
	textSecondary: hex("#B5ADD9"),
	textDisabled: hex("#6E678F"),
	textOnAccent: hex("#0A0718"),
	accent: hex("#3FF0FF"),
	accentLip: hex("#0A6F80"),
	success: hex("#7DFF6A"),
	warn: hex("#FFB02E"),
	danger: hex("#FF4A5C"),
	scrap: hex("#7DFF6A"),
	beamPower: hex("#3FF0FF"),
	coreShard: hex("#FF4FD8"),
	beamCore: hex("#E8FEFF"),
	beamMain: hex("#3FF0FF"),
	beamGlow: hex("#18B8D8"),
	beamDeep: hex("#0A6F80"),
	wreckFallback: hex("#5C6680"),
};

/** Glass panel opacity 72% means 28% transparency in Roblox terms (bible 6.2). */
export const GLASS_TRANSPARENCY = 0.28;
/** The top-edge bevel highlight: white at 14%. */
export const BEVEL_LIGHT_TRANSPARENCY = 0.86;

/**
 * Type (bible 6.1). Michroma and Titillium Web are both in Roblox's built-in Enum.Font list
 * (checked in @rbxts/types 1.0.964; how they render is checked by eye in the play test).
 * The bible's fallback, Titillium Web 900 uppercase for Michroma, applies only if that changes.
 */
export function uiFont(weight: Enum.FontWeight): Font {
	return new Font("rbxasset://fonts/families/TitilliumWeb.json", weight);
}

/** Michroma for the wordmark, zone titles and screen titles. Always uppercase. */
export function titleFont(): Font {
	return Font.fromEnum(Enum.Font.Michroma);
}

/** Sizes at the 1080 px reference height (bible 6.1); scaled with the screen by a UIScale. */
export const TYPE_SIZE = {
	wordmark: 96,
	screenTitle: 32,
	bigNumber: 44,
	cardTitle: 24,
	body: 18,
	label: 14,
	button: 22,
};

/** Bible 6.2: corner radii, spacing grid (4 px), panel padding and card gap. */
export const RADIUS = { panel: 20, card: 14, chip: 10 };
export const SPACE = { grid: 4, panelPadding: 20, cardGap: 12 };
/** Reference screen height for the size tokens above. */
export const REFERENCE_HEIGHT = 1080;
/** Minimum text size on phones (bible 6.1). */
export const MIN_TEXT_PX = 14;

/** Bible 6.4 button looks. */
export const BUTTON = {
	lipPx: 5,
	pressedLipPx: 1,
	pressedDropPx: 4,
	hoverScale: 1.03,
	pressedScale: 0.98,
	minTouchPx: 48,
};

/** Bible 6.6 motion: standard 220 ms ease-out, pop uses back-out; micro 120 ms; emphasis 420 ms. */
export const MOTION = {
	micro: 0.12,
	standard: 0.22,
	emphasis: 0.42,
	panelClose: 0.15,
};

/** A UICorner with the given radius in pixels. */
export function corner(radiusPx: number, parent: GuiObject): UICorner {
	const c = new Instance("UICorner");
	c.CornerRadius = new UDim(0, radiusPx);
	c.Parent = parent;
	return c;
}

/** A 1.5 px stroke in the given colour (bible 6.2 panel stroke). */
export function stroke(color: Color3, parent: GuiObject, thickness = 1.5): UIStroke {
	const s = new Instance("UIStroke");
	s.Color = color;
	s.Thickness = thickness;
	s.ApplyStrokeMode = Enum.ApplyStrokeMode.Border;
	s.Parent = parent;
	return s;
}

/** A glass panel (bible 6.2): tint at 72%, stroke, 20 px corners, top-edge highlight. */
export function glassPanel(name: string, parent: Instance): Frame {
	const f = new Instance("Frame");
	f.Name = name;
	f.BackgroundColor3 = COLORS.glassTint;
	f.BackgroundTransparency = GLASS_TRANSPARENCY;
	f.BorderSizePixel = 0;
	corner(RADIUS.panel, f);
	stroke(COLORS.stroke, f);
	const bevel = new Instance("Frame");
	bevel.Name = "Bevel";
	bevel.BackgroundColor3 = new Color3(1, 1, 1);
	bevel.BackgroundTransparency = BEVEL_LIGHT_TRANSPARENCY;
	bevel.BorderSizePixel = 0;
	bevel.Size = new UDim2(1, -2 * RADIUS.panel, 0, 1);
	bevel.Position = new UDim2(0, RADIUS.panel, 0, 1);
	bevel.Parent = f;
	const pad = new Instance("UIPadding");
	const p = new UDim(0, SPACE.panelPadding);
	pad.PaddingTop = p;
	pad.PaddingBottom = p;
	pad.PaddingLeft = p;
	pad.PaddingRight = p;
	pad.Parent = f;
	f.Parent = parent;
	return f;
}

export type ButtonKind = "primary" | "secondary" | "danger";

/** A chunky button with a bottom lip (bible 6.4). Returns the clickable TextButton. */
export function button(name: string, text: string, kind: ButtonKind, parent: Instance): TextButton {
	const b = new Instance("TextButton");
	b.Name = name;
	b.Text = text;
	b.AutoButtonColor = false;
	b.FontFace = uiFont(Enum.FontWeight.Heavy);
	b.TextSize = TYPE_SIZE.button;
	b.BorderSizePixel = 0;
	if (kind === "primary") {
		b.BackgroundColor3 = COLORS.accent;
		b.TextColor3 = COLORS.textOnAccent;
	} else if (kind === "danger") {
		b.BackgroundColor3 = COLORS.danger;
		b.TextColor3 = COLORS.textOnAccent;
	} else {
		b.BackgroundColor3 = COLORS.surface2;
		b.TextColor3 = COLORS.textPrimary;
		stroke(COLORS.stroke, b);
	}
	corner(RADIUS.card, b);
	if (kind !== "secondary") {
		// The lip: a darker strip just under the button's bottom edge. Children draw over their
		// parent, so it sits outside the button's box rather than behind it.
		const lip = new Instance("Frame");
		lip.Name = "Lip";
		lip.BackgroundColor3 = kind === "danger" ? COLORS.danger.Lerp(new Color3(0, 0, 0), 0.4) : COLORS.accentLip;
		lip.BorderSizePixel = 0;
		lip.Size = new UDim2(1, -RADIUS.card, 0, BUTTON.lipPx);
		lip.Position = new UDim2(0, RADIUS.card / 2, 1, 0);
		corner(BUTTON.lipPx, lip);
		lip.Parent = b;
	}
	b.Parent = parent;
	return b;
}
