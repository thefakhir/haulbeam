// BeamFx: the tow beam between the local player's emitter and the wreck (bible 2.3 and 4.3).
//
// Three Roblox Beams share the same two attachments: a wide halo (#18B8D8 at 40% opacity), the
// main cyan body and a thin bright core (#E8FEFF, the inner 30%), 1.2 studs wide at the emitter
// and 0.8 at the wreck. All emit light and ignore scene lighting, so Bloom picks them up. The main
// and core ribbons carry the chevron texture, scrolling toward the player at 2 tiles per second.
// A ParticleEmitter at the wreck end sends at most 30 motes per second toward the player; Lite
// mode turns the motes off. Values come from shared/look/beamStyle.ts. Tension colours (amber,
// red) are ready there and used from slice 3.
//
// The beam starts at the held emitter's glow_beam_attach part (the server welds the emitter to the
// right hand) or, without it, at a fixed offset from the root part.
import { Workspace } from "@rbxts/services";
import { imageUri } from "shared/art/loadPlan";
import { ART_IMAGES } from "shared/generated/art";
import { BeamStyle, beamStyle } from "shared/look/beamStyle";
import { isLite, onLiteChanged } from "client/settings/lite";

const EMITTER_ATTACHMENT = "HaulbeamBeamEmitter";
const EMITTER_MODEL = "HaulbeamEmitter";
const EMITTER_BEAM_PART = "glow_beam_attach";
/** Emitter position relative to the HumanoidRootPart when no emitter model is held. */
const EMITTER_OFFSET = new Vector3(1, 0.5, -1);

interface Ribbon {
	readonly beam: Beam;
	readonly widthScale: number;
	readonly role: "halo" | "main" | "core";
}

function makeBeam(name: string, widthScale: number): Beam {
	const beam = new Instance("Beam");
	beam.Name = name;
	beam.LightEmission = 1;
	beam.LightInfluence = 0;
	beam.FaceCamera = true;
	beam.Segments = 10;
	beam.Enabled = false;
	beam.SetAttribute("WidthScale", widthScale);
	return beam;
}

function applyStyle(ribbons: ReadonlyArray<Ribbon>, motes: ParticleEmitter, style: BeamStyle, chevron: string): void {
	for (const r of ribbons) {
		const color = r.role === "core" ? style.coreHex : r.role === "halo" ? style.haloHex : style.mainHex;
		r.beam.Color = new ColorSequence(Color3.fromHex(color));
		r.beam.Transparency = new NumberSequence(r.role === "halo" ? style.haloTransparency : 0);
		r.beam.Width0 = style.widthEmitter * r.widthScale;
		r.beam.Width1 = style.widthWreck * r.widthScale;
		if (r.role !== "halo" && chevron !== "") {
			r.beam.Texture = chevron;
			r.beam.TextureMode = Enum.TextureMode.Wrap;
			r.beam.TextureLength = style.chevronTileStuds;
			r.beam.TextureSpeed = style.textureSpeed;
		}
	}
	motes.Rate = style.motesPerSecond;
	motes.Color = new ColorSequence(Color3.fromHex(style.coreHex));
}

function makeMotes(): ParticleEmitter {
	const p = new Instance("ParticleEmitter");
	p.Name = "HaulbeamMotes";
	p.LightEmission = 1;
	p.LightInfluence = 0;
	p.Size = new NumberSequence(0.12, 0);
	p.Transparency = new NumberSequence(0.1, 1);
	p.Lifetime = new NumberRange(0.6, 0.9);
	p.Speed = new NumberRange(8, 12);
	p.SpreadAngle = new Vector2(8, 8);
	p.Enabled = false;
	return p;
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
	const style0 = beamStyle(0, isLite());
	const ribbons: Ribbon[] = [
		{ beam: makeBeam("HaulbeamHalo", style0.haloScale), widthScale: style0.haloScale, role: "halo" },
		{ beam: makeBeam("HaulbeamMain", 1), widthScale: 1, role: "main" },
		{ beam: makeBeam("HaulbeamCore", style0.coreScale), widthScale: style0.coreScale, role: "core" },
	];
	ribbons.forEach((r, i) => {
		r.beam.ZOffset = i * 0.01;
		r.beam.Parent = folder;
	});
	const motes = makeMotes();
	const chevron = imageUri(ART_IMAGES.beam_chevron.assetId);
	applyStyle(ribbons, motes, style0, chevron);
	onLiteChanged((lite) => applyStyle(ribbons, motes, beamStyle(0, lite), chevron));

	function emitter(): Attachment | undefined {
		const root = getCharacterRoot();
		if (root === undefined) return undefined;
		// Prefer the held emitter's beam point (bible 4.3), else a fixed offset from the root.
		const held = root.Parent?.FindFirstChild(EMITTER_MODEL)?.FindFirstChild(EMITTER_BEAM_PART, true);
		const host: BasePart = held !== undefined && held.IsA("BasePart") ? held : root;
		const existing = host.FindFirstChild(EMITTER_ATTACHMENT);
		if (existing !== undefined && existing.IsA("Attachment")) return existing;
		const a = new Instance("Attachment");
		a.Name = EMITTER_ATTACHMENT;
		if (host === root) a.Position = EMITTER_OFFSET;
		a.Parent = host;
		return a;
	}

	return {
		show(target) {
			const from = emitter();
			if (from === undefined) return;
			// Point the wreck-end attachment at the player, so the motes fly along the beam.
			if (from.WorldPosition.sub(target.WorldPosition).Magnitude > 1e-3) {
				target.WorldCFrame = CFrame.lookAt(target.WorldPosition, from.WorldPosition);
			}
			const first = ribbons[0].beam;
			if (first.Enabled && first.Attachment0 === from && first.Attachment1 === target) return;
			for (const r of ribbons) {
				r.beam.Attachment0 = from;
				r.beam.Attachment1 = target;
				r.beam.Enabled = true;
			}
			// Motes start at the wreck and fly toward the player along the beam.
			motes.EmissionDirection = Enum.NormalId.Front;
			motes.Parent = target;
			motes.Enabled = motes.Rate > 0;
		},
		hide() {
			for (const r of ribbons) {
				r.beam.Enabled = false;
				r.beam.Attachment1 = undefined;
			}
			motes.Enabled = false;
			motes.Parent = undefined;
		},
	};
}
