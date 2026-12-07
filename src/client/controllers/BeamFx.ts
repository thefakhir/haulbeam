// BeamFx: the glowing tow beam between the local player and the wreck.
//
// Three Roblox Beams share the same two attachments: a wide halo, the main cyan body and a thin
// bright core, which approximates the bible's look (core #E8FEFF for the inner 30%, main
// #3FF0FF, halo #18B8D8 at 40% opacity, 1.2 studs wide at the emitter and 0.8 at the wreck).
// All three emit light and ignore scene lighting, so the beam reads as neon.
// Slice 3: tension. From tow.strainTension the beam shifts to strain amber (#FFB02E) and its
// width jitters by up to 15%; above tow.overloadTension it turns overload red (#FF4A5C) and the
// halo flickers, the warning before an overload drop. Chevrons and motes come with slice 1b.

import { Workspace } from "@rbxts/services";
import { TOW } from "shared/content/generated";
import { COLORS } from "client/ui/theme";

const EMITTER_ATTACHMENT = "HaulbeamBeamEmitter";
/** Emitter position relative to the HumanoidRootPart: right hand height, slightly forward. */
const EMITTER_OFFSET = new Vector3(1, 0.5, -1);

const WIDTH_EMITTER = 1.2;
const WIDTH_WRECK = 0.8;
const HALO_SCALE = 2.5;
const CORE_SCALE = 0.3;
const HALO_TRANSPARENCY = 0.6;

function makeBeam(name: string, color: Color3, widthScale: number, transparency: number): Beam {
	const beam = new Instance("Beam");
	beam.Name = name;
	beam.Color = new ColorSequence(color);
	beam.Transparency = new NumberSequence(transparency);
	beam.LightEmission = 1;
	beam.LightInfluence = 0;
	beam.FaceCamera = true;
	beam.Segments = 1;
	beam.Width0 = WIDTH_EMITTER * widthScale;
	beam.Width1 = WIDTH_WRECK * widthScale;
	beam.Enabled = false;
	return beam;
}

export interface BeamFx {
	/** Show the beam from the character to the given attachment. */
	show(target: Attachment): void;
	hide(): void;
	/**
	 * Colour and width for a tension (0 = slack). Called every frame while towing. In Lite mode the
	 * colour still shifts, but the width jitter and halo flicker are off.
	 */
	setTension(tension: number, lite?: boolean): void;
}

const STRAIN = Color3.fromHex("#FFB02E");
const OVERLOAD = Color3.fromHex("#FF4A5C");
const WIDTH_JITTER = 0.15;

/** The main beam colour for a tension: cyan, then toward amber from strain, then red. */
export function tensionColor(tension: number): Color3 {
	if (tension > TOW.overloadTension) return OVERLOAD;
	if (tension < TOW.strainTension) return COLORS.beamMain;
	const t = (tension - TOW.strainTension) / (TOW.overloadTension - TOW.strainTension);
	return COLORS.beamMain.Lerp(STRAIN, math.clamp(0.5 + t / 2, 0, 1));
}

export function createBeamFx(getCharacterRoot: () => BasePart | undefined): BeamFx {
	// The beams live in their own folder, not under the character, so a respawn does not
	// destroy them; only the emitter attachment is recreated on the new character.
	const folder = new Instance("Folder");
	folder.Name = "HaulbeamBeam";
	folder.Parent = Workspace;
	const beams = [
		makeBeam("HaulbeamHalo", COLORS.beamGlow, HALO_SCALE, HALO_TRANSPARENCY),
		makeBeam("HaulbeamMain", COLORS.beamMain, 1, 0),
		makeBeam("HaulbeamCore", COLORS.beamCore, CORE_SCALE, 0),
	];
	beams.forEach((beam, i) => {
		beam.ZOffset = i * 0.01;
		beam.Parent = folder;
	});

	function emitter(): Attachment | undefined {
		const root = getCharacterRoot();
		if (root === undefined) return undefined;
		const existing = root.FindFirstChild(EMITTER_ATTACHMENT);
		if (existing !== undefined && existing.IsA("Attachment")) return existing;
		const a = new Instance("Attachment");
		a.Name = EMITTER_ATTACHMENT;
		a.Position = EMITTER_OFFSET;
		a.Parent = root;
		return a;
	}

	function setTension(tension: number, lite = false) {
		const [halo, main, core] = [beams[0], beams[1], beams[2]];
		const strained = tension >= TOW.strainTension;
		const color = tensionColor(tension);
		main.Color = new ColorSequence(color);
		halo.Color = new ColorSequence(strained ? color : COLORS.beamGlow);
		const jitter = strained && !lite ? 1 + (math.random() * 2 - 1) * WIDTH_JITTER : 1;
		const scales = [HALO_SCALE, 1, CORE_SCALE];
		beams.forEach((beam, i) => {
			beam.Width0 = WIDTH_EMITTER * scales[i] * jitter;
			beam.Width1 = WIDTH_WRECK * scales[i] * jitter;
		});
		// Above overload the halo flickers: the warning before the drop.
		const flicker = !lite && tension > TOW.overloadTension && math.random() < 0.5;
		halo.Transparency = new NumberSequence(flicker ? 1 : HALO_TRANSPARENCY);
		core.Enabled = main.Enabled;
	}

	return {
		show(target) {
			const from = emitter();
			if (from === undefined) return;
			const first = beams[0];
			if (first.Enabled && first.Attachment0 === from && first.Attachment1 === target) return;
			for (const beam of beams) {
				beam.Attachment0 = from;
				beam.Attachment1 = target;
				beam.Enabled = true;
			}
		},
		hide() {
			for (const beam of beams) {
				beam.Enabled = false;
				beam.Attachment1 = undefined;
			}
			setTension(0);
		},
		setTension(tension, lite) {
			setTension(tension, lite);
		},
	};
}
