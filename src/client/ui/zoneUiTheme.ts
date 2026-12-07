// The look of the zone gate panel and Relay Pad markers, as one object the components take.
// The default is built from today's tokens in ./theme; when slice 1b's full theme lands, only
// this file changes (INTEGRATION-slice5.md).

import { COLORS, GLASS_TRANSPARENCY, uiFont } from "./theme";

export interface ZoneUiTheme {
	readonly panel: Color3;
	readonly panelTransparency: number;
	readonly stroke: Color3;
	readonly text: Color3;
	readonly textOnAccent: Color3;
	readonly accent: Color3;
	readonly progress: Color3;
	readonly met: Color3;
	readonly unmet: Color3;
	readonly padOwned: Color3;
	readonly padForSale: Color3;
	readonly padTooExpensive: Color3;
	readonly padLocked: Color3;
	font(weight: Enum.FontWeight): Font;
}

export const DEFAULT_ZONE_UI_THEME: ZoneUiTheme = {
	panel: COLORS.glassTint,
	panelTransparency: GLASS_TRANSPARENCY,
	stroke: COLORS.stroke,
	text: COLORS.textPrimary,
	textOnAccent: COLORS.textOnAccent,
	accent: COLORS.accent,
	progress: COLORS.beamPower,
	met: Color3.fromHex("#8BE86A"),
	unmet: Color3.fromHex("#FF7A5C"),
	padOwned: COLORS.beamPower,
	padForSale: Color3.fromHex("#FFC23D"),
	padTooExpensive: Color3.fromHex("#8A94A6"),
	padLocked: Color3.fromHex("#5C6680"),
	font(weight) {
		return uiFont(weight);
	},
};
