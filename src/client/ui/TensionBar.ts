// The tension bar (slice 3): shown while towing, under the Scrap counter. It fills with tension
// (full at overload), cyan while slack, strain amber from tow.strainTension and overload red past
// tow.overloadTension, with the wreck's mass band beside it. Also the overload "bzzt": a red
// flash, a shaking "BZZT! OVERLOAD" and a short electric sound when the server drops the wreck.
import { SoundService, TweenService } from "@rbxts/services";
import { TOW } from "shared/content/generated";
import { tensionStage } from "shared/tow/tension";
import { COLORS, GLASS_TRANSPARENCY, uiFont } from "./theme";

const STRAIN = Color3.fromHex("#FFB02E");
const OVERLOAD = Color3.fromHex("#FF4A5C");
/**
 * A built-in Roblox sound for the bzzt. ASSUMED: the file ships in the client's content folder
 * (it did in past clients); if it does not, the sound is silent and the visual still plays.
 */
const BZZT_SOUND = "rbxasset://sounds/electronicpingshort.wav";

export interface TensionView {
	/** Show a tension and the wreck's mass band; undefined hides the bar. */
	readonly update: (tension: number | undefined, band: string) => void;
	readonly bzzt: () => void;
}

export function createTensionView(gui: ScreenGui): TensionView {
	const panel = new Instance("Frame");
	panel.Name = "TensionBar";
	panel.AnchorPoint = new Vector2(0.5, 0);
	panel.Position = new UDim2(0.5, 0, 0, 80);
	panel.Size = UDim2.fromOffset(260, 30);
	panel.BackgroundColor3 = COLORS.glassTint;
	panel.BackgroundTransparency = GLASS_TRANSPARENCY;
	panel.Visible = false;
	const corner = new Instance("UICorner");
	corner.CornerRadius = new UDim(0, 8);
	corner.Parent = panel;
	panel.Parent = gui;

	const track = new Instance("Frame");
	track.Name = "Track";
	track.Position = UDim2.fromOffset(8, 9);
	track.Size = new UDim2(1, -90, 0, 12);
	track.BackgroundColor3 = Color3.fromHex("#1B1E2B");
	track.BorderSizePixel = 0;
	track.Parent = panel;
	const fill = new Instance("Frame");
	fill.Name = "Fill";
	fill.Size = new UDim2(0, 0, 1, 0);
	fill.BorderSizePixel = 0;
	fill.BackgroundColor3 = COLORS.beamMain;
	fill.Parent = track;
	// The strain line, where the colour turns amber.
	const mark = new Instance("Frame");
	mark.Name = "StrainMark";
	mark.Position = new UDim2(TOW.strainTension / TOW.overloadTension, -1, 0, -3);
	mark.Size = new UDim2(0, 2, 1, 6);
	mark.BorderSizePixel = 0;
	mark.BackgroundColor3 = STRAIN;
	mark.Parent = track;

	const label = new Instance("TextLabel");
	label.Name = "Band";
	label.BackgroundTransparency = 1;
	label.AnchorPoint = new Vector2(1, 0);
	label.Position = new UDim2(1, -8, 0, 0);
	label.Size = new UDim2(0, 76, 1, 0);
	label.TextXAlignment = Enum.TextXAlignment.Right;
	label.FontFace = uiFont(Enum.FontWeight.Bold);
	label.TextSize = 14;
	label.TextColor3 = COLORS.textPrimary;
	label.Parent = panel;

	const bzztLabel = new Instance("TextLabel");
	bzztLabel.Name = "Bzzt";
	bzztLabel.BackgroundTransparency = 1;
	bzztLabel.AnchorPoint = new Vector2(0.5, 0.5);
	bzztLabel.Position = new UDim2(0.5, 0, 0.42, 0);
	bzztLabel.Size = UDim2.fromOffset(420, 60);
	bzztLabel.FontFace = uiFont(Enum.FontWeight.Heavy);
	bzztLabel.TextSize = 40;
	bzztLabel.TextColor3 = OVERLOAD;
	bzztLabel.Text = "BZZT! OVERLOAD";
	bzztLabel.TextTransparency = 1;
	const stroke = new Instance("UIStroke");
	stroke.Color = COLORS.textOnAccent;
	stroke.Thickness = 2;
	stroke.Transparency = 1;
	stroke.Parent = bzztLabel;
	bzztLabel.Parent = gui;

	const sound = new Instance("Sound");
	sound.Name = "HaulbeamBzzt";
	sound.SoundId = BZZT_SOUND;
	sound.Volume = 0.6;
	sound.PlaybackSpeed = 0.6;
	sound.Parent = SoundService;

	return {
		update: (tension, band) => {
			if (tension === undefined) {
				panel.Visible = false;
				return;
			}
			panel.Visible = true;
			const stage = tensionStage(tension, TOW);
			fill.Size = new UDim2(math.clamp(tension / TOW.overloadTension, 0, 1), 0, 1, 0);
			fill.BackgroundColor3 = stage === "overload" ? OVERLOAD : stage === "strain" ? STRAIN : COLORS.beamMain;
			label.Text = band === "" ? "TENSION" : band.upper();
		},
		bzzt: () => {
			pcall(() => SoundService.PlayLocalSound(sound));
			bzztLabel.TextTransparency = 0;
			stroke.Transparency = 0;
			bzztLabel.Rotation = 0;
			// A short shake, then fade.
			task.spawn(() => {
				for (let i = 0; i < 6; i++) {
					bzztLabel.Rotation = i % 2 === 0 ? 4 : -4;
					bzztLabel.Position = new UDim2(0.5, (i % 2 === 0 ? 1 : -1) * 6, 0.42, 0);
					task.wait(0.04);
				}
				bzztLabel.Rotation = 0;
				bzztLabel.Position = new UDim2(0.5, 0, 0.42, 0);
				TweenService.Create(bzztLabel, new TweenInfo(0.5), { TextTransparency: 1 }).Play();
				TweenService.Create(stroke, new TweenInfo(0.5), { Transparency: 1 }).Play();
			});
		},
	};
}
