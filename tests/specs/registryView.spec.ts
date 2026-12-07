// What the Registry screen shows (slice 7): silhouettes for unseen models, the stretch pages'
// progress, the preview camera, the terminal notch and the dock banner's place.
import { DOCK } from "shared/content/generated";
import { SIZES, VARIANTS } from "shared/content/generatedCollection";
import { REGISTRY_PAGES, STRETCH_PAGES } from "shared/content/generatedRegistry";
import { plotOrigin, plotSize, padOffset } from "shared/fleet/layout";
import { bannerPlacement, bannerText } from "shared/registry/banner";
import { RegistryBook, recordSeen } from "shared/registry/book";
import {
	FRAME_IMAGE_KEYS,
	PREVIEW_FOV_DEGREES,
	UNSEEN_TITLE,
	gridPage,
	notchGradientPoint,
	overallText,
	pageCount,
	previewCamera,
	stretchKindAt,
	stretchPage,
} from "shared/registry/view";
import { maxPadCount } from "shared/training/upgrades";
import { ART_IMAGES } from "shared/generated/art";
import { describe, expect } from "./harness";

function near(a: number, b: number, eps = 1e-6): boolean {
	return math.abs(a - b) <= eps;
}

describe("registry grid", (it) => {
	it("has a page per family, then the two stretch pages", () => {
		expect(pageCount()).toBe(REGISTRY_PAGES.size() + STRETCH_PAGES.size());
		expect(stretchKindAt(0) === undefined).toBe(true);
		expect(stretchKindAt(5)).toBe("sizes");
		expect(stretchKindAt(6)).toBe("variants");
		expect(stretchKindAt(7) === undefined).toBe(true);
	});
	it("an empty book shows five silhouettes with no name and no tier", () => {
		const page = gridPage({}, 0)!;
		expect(page.cells.size()).toBe(5);
		for (const c of page.cells) {
			expect(c.seen).toBe(false);
			expect(c.title).toBe(UNSEEN_TITLE);
			expect(c.rarity === undefined && c.frameKey === undefined).toBe(true);
		}
		expect(page.progressText).toBe("0/5 seen");
		expect(page.rewardText).toBe("Beam colour: 4 more");
		expect(page.emblemKey in ART_IMAGES).toBe(true);
	});
	it("a seen model shows its name and its tier's uploaded frame image", () => {
		const book: RegistryBook = {};
		recordSeen(book, { model: "scuttler_spindle", size: 10000, variant: "standard" });
		const page = gridPage(book, 0)!;
		const cell = page.cells.find((c) => c.model === "scuttler_spindle")!;
		expect(cell.seen).toBe(true);
		expect(cell.title).toBe("Spindle");
		expect(cell.frameKey).toBe("frame_rare");
		expect(page.cells.filter((c) => c.seen).size()).toBe(1);
	});
	it("every tier has an uploaded frame image", () => {
		let ok = true;
		for (const [, key] of pairs(FRAME_IMAGE_KEYS)) if (!(key in ART_IMAGES)) ok = false;
		expect(ok).toBe(true);
	});
	it("the overall line counts models and the banner", () => {
		expect(overallText({})).toBe("0/25 models · Dock banner: 19 more");
	});
	it("a page past the family pages is not a grid", () => {
		expect(gridPage({}, 5) === undefined).toBe(true);
	});
});

describe("registry stretch pages", (it) => {
	it("count sizes and variants seen across all 25 models, progress only", () => {
		const book: RegistryBook = {};
		recordSeen(book, { model: "walker_stomper", size: 6000, variant: "standard" });
		recordSeen(book, { model: "walker_stomper", size: 22000, variant: "prototype" });
		const sizes = stretchPage(book, "sizes");
		expect(sizes.total).toBe(25 * SIZES.size());
		expect(sizes.have).toBe(2);
		expect(sizes.rows.size()).toBe(1);
		expect(sizes.rows[0].have[0]).toBe(true);
		expect(sizes.rows[0].have[SIZES.size() - 1]).toBe(true);
		expect(sizes.progressText).toBe(`2/${25 * SIZES.size()} found · progress only`);
		const variants = stretchPage(book, "variants");
		expect(variants.total).toBe(25 * VARIANTS.size());
		expect(variants.have).toBe(2);
		expect(variants.columns.size()).toBe(VARIANTS.size());
	});
});

describe("registry preview camera", (it) => {
	const cam = previewCamera({ x: -1, y: 0, z: -1 }, { x: 1, y: 3, z: 1 });
	it("looks at the bounds centre with the bible's 35 degree field of view", () => {
		expect(cam.fieldOfView).toBe(PREVIEW_FOV_DEGREES);
		expect(cam.target.x).toBe(0);
		expect(cam.target.y).toBe(1.5);
		expect(cam.target.z).toBe(0);
	});
	it("stands in front (-Z), to the right (+X), 15 degrees above", () => {
		const dx = cam.position.x - cam.target.x;
		const dy = cam.position.y - cam.target.y;
		const dz = cam.position.z - cam.target.z;
		expect(dz < 0 && dx > 0 && dy > 0).toBe(true);
		const horizontal = math.sqrt(dx * dx + dz * dz);
		expect(near(math.deg(math.atan2(dy, horizontal)), 15)).toBe(true);
		expect(near(math.deg(math.atan2(dx, -dz)), 30)).toBe(true);
	});
	it("is far enough that the bounding sphere fits the view", () => {
		const dx = cam.position.x - cam.target.x;
		const dy = cam.position.y - cam.target.y;
		const dz = cam.position.z - cam.target.z;
		const distance = math.sqrt(dx * dx + dy * dy + dz * dz);
		const radius = math.sqrt(4 + 9 + 4) / 2;
		expect(distance * math.sin(math.rad(PREVIEW_FOV_DEGREES / 2)) >= radius).toBe(true);
	});
});

describe("terminal notch", (it) => {
	it("cuts 14 px from a W x H panel's corner along the 45 degree gradient", () => {
		expect(near(notchGradientPoint(720, 480, 14), 1 - 14 / 1200)).toBe(true);
		expect(notchGradientPoint(0, 480, 14)).toBe(1);
	});
});

describe("dock banner", (it) => {
	it("stands on each plot's outer edge, facing the deck centre, clear of every pad", () => {
		const maxPads = maxPadCount(DOCK);
		for (let i = 0; i < DOCK.plotCount; i++) {
			const b = bannerPlacement(i, maxPads, DOCK.padSpacingStuds);
			const o = plotOrigin(i);
			const size = plotSize(maxPads, DOCK.padSpacingStuds);
			expect(math.abs(b.centre.x - o.x) <= size.x / 2).toBe(true);
			expect(b.width <= size.z).toBe(true);
			// Faces back toward x = 0.
			expect(math.sign(b.facing.x) === -math.sign(o.x)).toBe(true);
			for (let pad = 0; pad < maxPads; pad++) {
				const off = padOffset(pad, maxPads, DOCK.padSpacingStuds);
				const padEdge = math.abs(off.x) + DOCK.padDiameterStuds / 2;
				expect(math.abs(b.centre.x - o.x) - b.thickness / 2 > padEdge).toBe(true);
			}
			expect(b.centre.y - b.height / 2 >= o.y).toBe(true);
		}
	});
	it("shows the models seen", () => {
		expect(bannerText(19, 25)).toBe("REGISTRY 19/25");
	});
});
