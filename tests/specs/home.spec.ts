// The home dock look: facing, the sign text, and that the gate, sign and stand-in stay clear of
// the pads, the bay side and the part budget.
import { DOCK } from "shared/content/generated";
import {
	HOME_FALLBACK,
	HOME_GATE_Z,
	HOME_PARTS_PER_PLOT,
	HOME_SIGN_BOX,
	SIGN_NAME_MAX,
	homeFacing,
	signDock,
	signName,
} from "shared/fleet/home";
import { PAD_COLUMNS, padOffset, plotOrigin, plotSize } from "shared/fleet/layout";
import { maxPadCount } from "shared/training/upgrades";
import { plotBay } from "shared/tow/bay";
import { Vec3 } from "shared/tow/vec";
import { describe, expect } from "./harness";

const MAX_PADS = maxPadCount(DOCK);
const SIZE = plotSize(MAX_PADS, DOCK.padSpacingStuds);

interface Box {
	readonly centre: Vec3;
	readonly size: Vec3;
}

/** The home's boxes in the local frame: X along the plot's short side, -Z toward the bay. */
function homeBoxes(): Array<Box> {
	const out = new Array<Box>();
	out.push(HOME_SIGN_BOX);
	for (const b of HOME_FALLBACK) out.push(b);
	return out;
}

/** The pad grid's footprint in the local frame (world z is local X, world x is local -Z or +Z). */
function padFootprint(): { readonly halfX: number; readonly halfZ: number } {
	let halfX = 0;
	let halfZ = 0;
	const r = DOCK.padDiameterStuds / 2;
	for (let p = 0; p < MAX_PADS; p++) {
		const off = padOffset(p, MAX_PADS, DOCK.padSpacingStuds);
		halfX = math.max(halfX, math.abs(off.z) + r);
		halfZ = math.max(halfZ, math.abs(off.x) + r);
	}
	return { halfX, halfZ };
}

describe("home dock layout", (it) => {
	it("faces every plot toward the deck centre line and its own bay", () => {
		let ok = true;
		for (let i = 0; i < DOCK.plotCount; i++) {
			const o = plotOrigin(i);
			const f = homeFacing(i);
			const bay = plotBay(i);
			if (math.sign(f.x) !== -math.sign(o.x) || f.y !== 0 || f.z !== 0) ok = false;
			if (math.sign(bay.centre.x - o.x) !== math.sign(f.x)) ok = false;
		}
		expect(ok).toBe(true);
	});

	it("keeps the gate and sign on the back edge, never over a pad", () => {
		const pads = padFootprint();
		let ok = true;
		for (const b of homeBoxes()) {
			const back = b.centre.z - b.size.z / 2;
			const lowest = b.centre.y - b.size.y / 2;
			const overPads = math.abs(b.centre.x) - b.size.x / 2 < pads.halfX && back < pads.halfZ;
			// Only the hazard strip on the front edge may sit low enough to touch a pad's row.
			if (b.centre.z > 0 && overPads && lowest < 4) ok = false;
			if (b.centre.z > 0 && back < SIZE.x / 2 - 0.5) ok = false;
		}
		expect(ok).toBe(true);
		expect(HOME_GATE_Z > pads.halfZ).toBe(true);
	});

	it("keeps the bay side low: nothing in front of the plot is taller than the rim", () => {
		let ok = true;
		for (const b of homeBoxes()) {
			if (b.centre.z < 0 && b.centre.y + b.size.y / 2 > 1) ok = false;
			// Nothing reaches past the front rim into the bay.
			if (b.centre.z - b.size.z / 2 < -(SIZE.x / 2 + 1.2 + 0.01)) ok = false;
		}
		expect(ok).toBe(true);
	});

	it("stays within the plot's width, so neighbouring homes never touch", () => {
		let ok = true;
		for (const b of homeBoxes()) if (math.abs(b.centre.x) + b.size.x / 2 > SIZE.z / 2 + 1.2) ok = false;
		expect(ok).toBe(true);
	});

	it("hangs the sign above the Registry banner's 3.4-stud height and inside the arch", () => {
		const s = HOME_SIGN_BOX;
		expect(s.centre.y - s.size.y / 2 > 4).toBe(true);
		expect(s.centre.y + s.size.y / 2 < 17).toBe(true);
	});

	it("fits 8 full docks in the server part budget", () => {
		// Worst case from content/dock.json5: 12 primitive bots of 12 parts, 12 pad meshes of 4
		// parts, the deck and the impostor, plus the home.
		const perPlot = MAX_PADS * DOCK.maxPartsPerBot + MAX_PADS * 4 + 2 + HOME_PARTS_PER_PLOT;
		expect(DOCK.plotCount * perPlot <= DOCK.serverPartBudget).toBe(true);
		expect(HOME_FALLBACK.size() + 1).toBe(HOME_PARTS_PER_PLOT);
	});

	it("lays the pads out the way the footprint above assumes", () => {
		expect(PAD_COLUMNS).toBe(4);
		expect(SIZE.x > SIZE.z).toBe(true);
	});
});

describe("home dock sign", (it) => {
	it("names a free plot OPEN DOCK and an owner without a known name HAULER", () => {
		expect(signName(0, "Someone")).toBe("OPEN DOCK");
		expect(signName(123, undefined)).toBe("HAULER");
		expect(signName(123, "   ")).toBe("HAULER");
	});
	it("shows the display name trimmed, without control characters", () => {
		expect(signName(1, "  Nova  ")).toBe("Nova");
		expect(signName(1, "No\nva")).toBe("Nova");
	});
	it("cuts long names to SIGN_NAME_MAX characters, counting UTF-8 characters", () => {
		expect(signName(1, string.rep("a", 30))).toBe(string.rep("a", SIGN_NAME_MAX));
		const accented = string.rep("é", 25);
		const [n] = utf8.len(signName(1, accented));
		expect(n).toBe(SIGN_NAME_MAX);
	});
	it("numbers docks from 1", () => {
		expect(signDock(0)).toBe("DOCK 1");
		expect(signDock(7)).toBe("DOCK 8");
	});
});
