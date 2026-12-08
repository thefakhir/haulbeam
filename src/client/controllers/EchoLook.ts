// Echo bots (the Derelict Signal) outlined in the Echo colour on every dock: a Highlight on the
// nearest few (content/bolt9.json5 echoHighlights; Roblox caps Highlights) and a SelectionBox on
// the rest. Lite mode uses SelectionBoxes only. Rechecked twice a second; each outline is a
// local child of the bot model, named so it is found and replaced.
import { Players, Workspace } from "@rbxts/services";
import { BOLT9 } from "shared/content/generatedBolt9";
import { MUTATIONS } from "shared/content/generatedWeather";
import { echoOutlines } from "shared/daily/echoLook";
import { ECHO } from "shared/daily/signal";
import { DOCKS_FOLDER, PLOT_BOTS_FOLDER } from "shared/fleet/contract";
import { isLite } from "client/settings/lite";
import { mutationsOf } from "./MutationLook";

const OUTLINE = "HaulbeamEchoOutline";
const REFRESH_SECONDS = 0.5;

function echoColour(): Color3 {
	for (const m of MUTATIONS) if (m.id === ECHO) return Color3.fromHex(m.auraHex);
	return Color3.fromHex("#8CFFF0");
}

function echoBots(): Array<Model> {
	const out = new Array<Model>();
	const docks = Workspace.FindFirstChild(DOCKS_FOLDER);
	if (!docks) return out;
	for (const plot of docks.GetChildren()) {
		const bots = plot.FindFirstChild(PLOT_BOTS_FOLDER);
		if (!bots) continue;
		for (const m of bots.GetChildren()) if (m.IsA("Model") && mutationsOf(m).includes(ECHO)) out.push(m);
	}
	return out;
}

function setOutline(model: Model, kind: "highlight" | "box", colour: Color3): void {
	const existing = model.FindFirstChild(OUTLINE);
	if (existing !== undefined && existing.GetAttribute("Kind") === kind) return;
	existing?.Destroy();
	if (kind === "highlight") {
		const h = new Instance("Highlight");
		h.Name = OUTLINE;
		h.FillTransparency = 1;
		h.OutlineColor = colour;
		h.DepthMode = Enum.HighlightDepthMode.Occluded;
		h.SetAttribute("Kind", kind);
		h.Adornee = model;
		h.Parent = model;
	} else {
		const b = new Instance("SelectionBox");
		b.Name = OUTLINE;
		b.Color3 = colour;
		b.LineThickness = 0.05;
		b.SurfaceTransparency = 1;
		b.SetAttribute("Kind", kind);
		b.Adornee = model;
		b.Parent = model;
	}
}

export function startEchoLook(): void {
	const colour = echoColour();
	task.spawn(() => {
		for (;;) {
			const [ok, err] = pcall(() => {
				const bots = echoBots();
				const root = Players.LocalPlayer.Character?.FindFirstChild("HumanoidRootPart");
				const from = root !== undefined && root.IsA("BasePart") ? root.Position : Workspace.CurrentCamera?.CFrame.Position;
				const distances = bots.map((m) => (from === undefined ? 0 : m.GetPivot().Position.sub(from).Magnitude));
				const outlines = echoOutlines(distances, BOLT9.echoHighlights, isLite());
				bots.forEach((m, i) => setOutline(m, outlines[i], colour));
			});
			if (!ok) warn(`[Haulbeam] Echo look: ${tostring(err)}`);
			task.wait(REFRESH_SECONDS);
		}
	});
}
