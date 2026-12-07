// Minimal UI and beam tokens for the walking skeleton, taken from the art bible's palette.
// Slice 1b replaces this with the full theme (fonts, glass panels, buttons, motion).

export const COLORS = {
	beamCore: Color3.fromHex("#E8FEFF"),
	beamMain: Color3.fromHex("#3FF0FF"),
	beamGlow: Color3.fromHex("#18B8D8"),
	beamDeep: Color3.fromHex("#0A6F80"),
	textPrimary: Color3.fromHex("#F3F0FF"),
	textOnAccent: Color3.fromHex("#0A0718"),
	glassTint: Color3.fromHex("#150F2E"),
	stroke: Color3.fromHex("#3A2F6B"),
	accent: Color3.fromHex("#3FF0FF"),
	accentLip: Color3.fromHex("#0A6F80"),
	beamPower: Color3.fromHex("#3FF0FF"),
	wreckFallback: Color3.fromHex("#5C6680"),
};

/** Glass panel opacity 72% means 28% transparency in Roblox terms. */
export const GLASS_TRANSPARENCY = 0.28;

/**
 * Titillium Web is the bible's UI font. Whether it ships with Roblox is not checked yet; if the
 * family file is missing, Roblox falls back to its default font.
 */
export function uiFont(weight: Enum.FontWeight): Font {
	return new Font("rbxasset://fonts/families/TitilliumWeb.json", weight);
}

/** Bible motion: standard 220 ms ease-out, pop uses back-out. */
export const MOTION = {
	micro: 0.12,
	standard: 0.22,
	emphasis: 0.42,
};
