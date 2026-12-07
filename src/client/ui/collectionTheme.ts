// SEAM: the colours, font and motion the collection UI (reveal card, odds viewer) uses.
// The default is built from slice 1's minimal theme; slice 1b's full theme (bible 6) replaces it
// by passing its own CardTheme, so these components never import a theme module that may move.
import { COLORS, GLASS_TRANSPARENCY, MOTION, uiFont } from "./theme";

export interface CardTheme {
	readonly glass: Color3;
	readonly glassTransparency: number;
	readonly stroke: Color3;
	readonly text: Color3;
	readonly textOnAccent: Color3;
	readonly accent: Color3;
	/** Scrap green (bible 6.6). */
	readonly scrap: Color3;
	readonly font: (weight: Enum.FontWeight) => Font;
	readonly motionStandard: number;
}

export const DEFAULT_CARD_THEME: CardTheme = {
	glass: COLORS.glassTint,
	glassTransparency: GLASS_TRANSPARENCY,
	stroke: COLORS.stroke,
	text: COLORS.textPrimary,
	textOnAccent: COLORS.textOnAccent,
	accent: COLORS.accent,
	scrap: Color3.fromHex("#7DFF6A"),
	font: uiFont,
	motionStandard: MOTION.standard,
};
