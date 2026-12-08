// The beam emitter every player holds (bible 4.3: a short fat barrel, three prongs, glowing core;
// a tool, not a weapon). The server welds a clone of the ship_beam_emitter template to the
// character's right hand, so every player sees it. The client's beam starts at the emitter's
// glow_beam_attach part when it is there, else at a fixed offset from the root part.
import { ArtModelKey } from "shared/generated/art";
import { template } from "./AssetLoader";

export const EMITTER_MODEL_NAME = "HaulbeamEmitter";
/** The part of the emitter where the beam starts (a Glow part in ship_beam_emitter.glb). */
export const EMITTER_BEAM_PART = "glow_beam_attach";

const KEY: ArtModelKey = "ship_beam_emitter";
/** The emitter is 2.4 studs long; at this scale it fits a 5-stud avatar's hand. */
const SCALE = 0.55;
/** Templates may still be loading when the first character spawns. */
const WAIT_SECONDS = 50;

function hand(character: Model): BasePart | undefined {
	const h = character.WaitForChild("RightHand", 5) ?? character.FindFirstChild("Right Arm");
	return h !== undefined && h.IsA("BasePart") ? h : undefined;
}

export function attachEmitter(character: Model): void {
	task.spawn(() => {
		const deadline = os.clock() + WAIT_SECONDS;
		let t = template(KEY);
		while (t === undefined && os.clock() < deadline) {
			task.wait(0.5);
			t = template(KEY);
		}
		if (t === undefined || t.GetAttribute("Fallback") === true) return; // no box in the hand
		// CharacterAdded fires just before the character is parented; on a respawn the template is
		// already loaded, so wait for the parent instead of giving up.
		const parentBy = os.clock() + 10;
		while (character.Parent === undefined && os.clock() < parentBy) task.wait(0.1);
		const h = hand(character);
		if (h === undefined || character.Parent === undefined) return;
		const m = t.Clone();
		m.Name = EMITTER_MODEL_NAME;
		m.ScaleTo(SCALE);
		// Barrel forward along the hand's look direction, just below the grip.
		m.PivotTo(h.CFrame.mul(new CFrame(0, -0.45, -0.2)));
		for (const d of m.GetDescendants()) {
			if (!d.IsA("BasePart")) continue;
			d.Anchored = false;
			d.CanCollide = false;
			d.CanQuery = false;
			d.CanTouch = false;
			d.Massless = true;
			const weld = new Instance("WeldConstraint");
			weld.Part0 = h;
			weld.Part1 = d;
			weld.Parent = d;
		}
		m.Parent = character;
	});
}
