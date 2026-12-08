// PhotoStage (slice 11b): who may open it, where it stands, and that its fixed camera frames the
// hero shot of bible 8 (shared/photo/stage.ts).
import { DEBUG_UNIVERSE_IDS, FLAG_DEFAULTS } from "shared/content/generated";
import {
	PHOTO_LAYOUT,
	PhotoGateContext,
	STAGE_ORIGIN,
	avatarYaw,
	gripPoint,
	onMark,
	photoStageAllowed,
	pieceLocalToStage,
	projectToFrame,
	rootHeightAboveFeet,
	stageToWorld,
	wantsPhotoStage,
} from "shared/photo/stage";
import { vec } from "shared/tow/vec";
import { zoneAt } from "shared/zones/layout";
import { describe, expect } from "./harness";

const TEST_UNIVERSE = 10782075511;
const PROD_UNIVERSE = 99999;
const OWNER = 42;

function ctx(over: Partial<PhotoGateContext> = {}): PhotoGateContext {
	return {
		flagOn: true,
		universeId: TEST_UNIVERSE,
		testUniverseIds: [TEST_UNIVERSE],
		creatorIsUser: true,
		creatorId: OWNER,
		userId: OWNER,
		launchData: { photo: 1 },
		...over,
	};
}

function near(actual: number, expected: number, tolerance: number): boolean {
	return math.abs(actual - expected) <= tolerance;
}

describe("photoStageAllowed", (it) => {
	it("opens for the owner in TEST with the flag on and launch data {photo: 1}", () => {
		expect(photoStageAllowed(ctx())).toBe(true);
	});
	it("refuses to load outside TEST", () => {
		expect(photoStageAllowed(ctx({ universeId: PROD_UNIVERSE }))).toBe(false);
		expect(photoStageAllowed(ctx({ universeId: 0 }))).toBe(false);
		expect(photoStageAllowed(ctx({ testUniverseIds: [] }))).toBe(false);
	});
	it("refuses when the flag is off", () => {
		expect(photoStageAllowed(ctx({ flagOn: false }))).toBe(false);
	});
	it("refuses anyone but the experience's owner", () => {
		expect(photoStageAllowed(ctx({ userId: 7 }))).toBe(false);
		expect(photoStageAllowed(ctx({ creatorIsUser: false }))).toBe(false);
		expect(photoStageAllowed(ctx({ creatorId: 0, userId: 0 }))).toBe(false);
	});
	it("refuses without the photo launch data", () => {
		// (a spread cannot set a key to nil in Luau, so build this context in full)
		const noData: PhotoGateContext = {
			flagOn: true,
			universeId: TEST_UNIVERSE,
			testUniverseIds: [TEST_UNIVERSE],
			creatorIsUser: true,
			creatorId: OWNER,
			userId: OWNER,
			launchData: undefined,
		};
		expect(photoStageAllowed(noData)).toBe(false);
		expect(photoStageAllowed(ctx({ launchData: { photo: 0 } }))).toBe(false);
		expect(photoStageAllowed(ctx({ launchData: { photo: "1" } }))).toBe(false);
		expect(photoStageAllowed(ctx({ launchData: "photo" }))).toBe(false);
		expect(photoStageAllowed(ctx({ launchData: { other: 1 } }))).toBe(false);
	});
	it("uses the TEST universe list from content/flags.json5, which has no PROD id", () => {
		expect(DEBUG_UNIVERSE_IDS.includes(TEST_UNIVERSE)).toBe(true);
		expect(DEBUG_UNIVERSE_IDS.size()).toBe(1);
		expect(typeIs(FLAG_DEFAULTS.photoStage, "boolean")).toBe(true);
	});
});

describe("wantsPhotoStage", (it) => {
	it("accepts photo = 1 or true", () => {
		expect(wantsPhotoStage({ photo: 1 })).toBe(true);
		expect(wantsPhotoStage({ photo: true })).toBe(true);
	});
	it("rejects everything else", () => {
		expect(wantsPhotoStage(undefined)).toBe(false);
		expect(wantsPhotoStage(1)).toBe(false);
		expect(wantsPhotoStage({ photo: 2 })).toBe(false);
		expect(wantsPhotoStage({})).toBe(false);
	});
});

describe("stage placement", (it) => {
	it("stands outside every zone, so the zone access check leaves the avatar alone", () => {
		const L = PHOTO_LAYOUT;
		const points = [L.avatarFeet, L.strider.position, L.camera.position, ...L.deckTiles, ...L.background.map((p) => p.position)];
		for (const p of points) expect(zoneAt(stageToWorld(p))).toBe(undefined);
		expect(STAGE_ORIGIN.x <= -1000).toBe(true);
	});
	it("puts the R15 root at hip height plus half the root, and R6 at 3 studs", () => {
		expect(rootHeightAboveFeet(true, 2, 2)).toBe(3);
		expect(rootHeightAboveFeet(false, 0, 2)).toBe(3);
		expect(rootHeightAboveFeet(true, 0, 2)).toBe(3);
	});
	it("onMark tells a posed root from one the engine moved to the spawn", () => {
		const feet = stageToWorld(PHOTO_LAYOUT.avatarFeet);
		expect(onMark(vec(feet.x, feet.y + 3, feet.z), feet)).toBe(true);
		expect(onMark(vec(feet.x + 0.3, feet.y + 3, feet.z - 0.3), feet)).toBe(true);
		expect(onMark(vec(0, 5, 0), feet)).toBe(false);
		expect(onMark(vec(feet.x + 1, feet.y, feet.z), feet)).toBe(false);
	});
	it("turns the avatar three-quarter back: it faces away from the camera and to the right", () => {
		const yaw = avatarYaw();
		// LookVector of CFrame.Angles(0, yaw, 0) is (-sin yaw, 0, -cos yaw)
		const look = vec(-math.sin(yaw), 0, -math.cos(yaw));
		expect(look.z < -0.3).toBe(true);
		expect(look.x > 0.3).toBe(true);
	});
	it("makes the Strider Colossal: twice the 5-stud avatar or more", () => {
		expect(PHOTO_LAYOUT.strider.height >= 9.5).toBe(true);
		expect(PHOTO_LAYOUT.strider.rarity).toBe("L");
	});
});

describe("fixed camera frames bible 8", (it) => {
	const cam = PHOTO_LAYOUT.camera;
	const aspect = 16 / 9;
	it("is the hero camera: 40 degrees, horizon tilted 6 degrees", () => {
		expect(cam.fovDeg).toBe(40);
		expect(cam.rollDeg).toBe(6);
	});
	it("puts the beam's grip on the Strider at about (62%, 40%)", () => {
		const p = projectToFrame(cam, gripPoint(), aspect);
		expect(p !== undefined && near(p.x, 0.62, 0.06) && near(p.y, 0.4, 0.06)).toBe(true);
	});
	it("makes the Strider about 78% of the frame height, its top near the top edge", () => {
		const s = PHOTO_LAYOUT.strider;
		const top = projectToFrame(cam, pieceLocalToStage(s, vec(0, s.height, 0)), aspect);
		const feet = projectToFrame(cam, s.position, aspect);
		expect(top !== undefined && feet !== undefined).toBe(true);
		if (top && feet) {
			if (!near(feet.y - top.y, 0.78, 0.12)) error(`Strider spans ${feet.y - top.y} of the frame height`);
			if (top.y >= 0.1) error(`Strider top at ${top.y}`);
			expect(feet.x > 0.5).toBe(true);
		}
	});
	it("puts the avatar in the left third", () => {
		const p = projectToFrame(cam, PHOTO_LAYOUT.avatarFeet, aspect);
		expect(p !== undefined && p.x < 1 / 3).toBe(true);
	});
	it("puts the Orbiter upper left and the Driftling upper right", () => {
		const [orb, drift] = PHOTO_LAYOUT.background;
		const o = projectToFrame(cam, orb.position, aspect);
		const d = projectToFrame(cam, drift.position, aspect);
		expect(o !== undefined && o.x < 0.25 && o.y < 0.35).toBe(true);
		expect(d !== undefined && d.x > 0.75 && d.y < 0.4).toBe(true);
	});
	it("does not see points behind it", () => {
		expect(projectToFrame(cam, vec(cam.position.x, cam.position.y, cam.position.z + 5), aspect)).toBe(undefined);
	});
});
