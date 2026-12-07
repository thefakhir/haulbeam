// BeamFx: the glowing tow beam between the local player and the wreck.
//
// Three Roblox Beams share the same two attachments: a wide halo, the main cyan body and a thin
// bright core, which approximates the bible's look (core #E8FEFF for the inner 30%, main
// #3FF0FF, halo #18B8D8 at 40% opacity, 1.2 studs wide at the emitter and 0.8 at the wreck).
// All three emit light and ignore scene lighting, so the beam reads as neon. Chevrons,
// tension colours and motes come in later slices.

import { Workspace } from "@rbxts/services";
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
		},
	};
}
