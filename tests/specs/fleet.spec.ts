// Fleet rules: reboot onto a pad or into storage, the storage cap, uid re-keying, the bot
// ledger, Beam Power per tow, pad pruning, plot layout, the debug gate and the Lite/perf helpers.
// Run: scripts/test-file.sh tests/specs/fleet.spec.ts
import { audit } from "@haulbeam/ledger";
import { DOCK } from "shared/content/generated";
import { PLACEHOLDER_ROLLS } from "shared/content/generatedCollection";
import { debugAllowed, debugUniverseAllowed, parseGrant } from "shared/fleet/debugGate";
import { BEAM_POWER_PER_TOW, canReboot, dockedBots, placeholderBot, pruneDocked, rebootBot } from "shared/fleet/fleet";
import { freePlot, padOffset, plotOrigin, plotSize } from "shared/fleet/layout";
import { maxPadCount } from "shared/training/upgrades";
import {
	LiteDetector,
	deviceClass,
	fpsBucket,
	isDeviceClass,
	isFpsBucket,
	liteActive,
	nextLiteSetting,
} from "shared/fleet/perf";
import { CountingIds, IdSource } from "shared/ids";
import { botCount, newProfile } from "shared/profile/schema";
import { describe, expect } from "./harness";

const CAPS = { padCount: 6, storageCap: 10 };

describe("reboot", (it) => {
	it("fills pads first, then storage, and counts each bot in the ledger", () => {
		const data = newProfile();
		const ids = new CountingIds("b");
		for (let i = 0; i < 6; i++) {
			const r = rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, CAPS);
			expect(r.ok && r.placed).toBe("pad");
			expect(r.ok && r.pad).toBe(i);
		}
		const r7 = rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, CAPS);
		expect(r7.ok && r7.placed).toBe("storage");
		expect(botCount(data)).toBe(7);
		expect(data.docked.size()).toBe(6);
		expect(data.ledger.botsMinted).toBe(7);
		expect(audit(data, botCount(data)).ok).toBe(true);
		expect(data.beamPower).toBe(7 * BEAM_POWER_PER_TOW);
	});
	it("refuses at the storage cap and changes nothing", () => {
		const data = newProfile();
		const ids = new CountingIds("b");
		for (let i = 0; i < CAPS.storageCap; i++) rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, CAPS);
		expect(canReboot(data, CAPS)).toBe(false);
		const r = rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, CAPS);
		expect(r.ok).toBe(false);
		expect(!r.ok && r.reason).toBe("storage_full");
		expect(botCount(data)).toBe(CAPS.storageCap);
		expect(data.beamPower).toBe(CAPS.storageCap);
	});
	it("re-keys when a uid is already taken", () => {
		const data = newProfile();
		const stuck: IdSource = {
			next() {
				return "same";
			},
		};
		rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), new CountingIds("same"), CAPS);
		const ids = new CountingIds("same");
		const r = rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, CAPS);
		expect(r.ok && r.uid).toBe("same2");
		expect(botCount(data)).toBe(2);
		data.bots.same = placeholderBot(PLACEHOLDER_ROLLS);
		expect(pcall(() => rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), stuck, CAPS))[0]).toBe(false);
	});
	it("uses the placeholder rolls until slice 4", () => {
		const bot = placeholderBot(PLACEHOLDER_ROLLS);
		expect(bot.model).toBe("scuttler_rustback");
		expect(bot.rarity).toBe("C");
		expect(bot.size).toBe(10000);
		expect(bot.state).toBe("owned");
		expect(bot.origin).toBe("tow");
	});
	it("prunes pad entries for missing bots, duplicates and extra pads", () => {
		const data = newProfile();
		const ids = new CountingIds("b");
		for (let i = 0; i < 8; i++) rebootBot(data, placeholderBot(PLACEHOLDER_ROLLS), ids, CAPS);
		data.docked = ["gone", "b1", "b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8"];
		pruneDocked(data, CAPS);
		expect(data.docked.size()).toBe(6);
		expect(data.docked[0]).toBe("b1");
		const docked = dockedBots(data);
		expect(docked.size()).toBe(6);
		expect(docked[5].pad).toBe(5);
	});
});

describe("dock layout", (it) => {
	// Slice 3: plots are laid out for the most pads the Dock Pads upgrade gives (12).
	const MAX = maxPadCount(DOCK);
	it("gives each of the 8 plots its own place, clear of the others", () => {
		const size = plotSize(MAX, DOCK.padSpacingStuds);
		for (let i = 0; i < DOCK.plotCount; i++) {
			for (let j = i + 1; j < DOCK.plotCount; j++) {
				const a = plotOrigin(i);
				const b = plotOrigin(j);
				const apart = math.abs(a.x - b.x) >= size.x || math.abs(a.z - b.z) >= size.z;
				expect(apart).toBe(true);
			}
		}
	});
	it("keeps all 12 pads inside the plot and apart from each other", () => {
		expect(MAX).toBe(12);
		const size = plotSize(MAX, DOCK.padSpacingStuds);
		for (let p = 0; p < MAX; p++) {
			const o = padOffset(p, MAX, DOCK.padSpacingStuds);
			expect(math.abs(o.x) + DOCK.padDiameterStuds / 2 <= size.x / 2).toBe(true);
			expect(math.abs(o.z) + DOCK.padDiameterStuds / 2 <= size.z / 2).toBe(true);
			for (let q = p + 1; q < MAX; q++) {
				const r = padOffset(q, MAX, DOCK.padSpacingStuds);
				const d = math.sqrt((o.x - r.x) ** 2 + (o.z - r.z) ** 2);
				expect(d >= DOCK.padDiameterStuds).toBe(true);
			}
		}
	});
	it("keeps the plots on the deck and clear of the wreck lanes and the dock bay", () => {
		const size = plotSize(MAX, DOCK.padSpacingStuds);
		for (let i = 0; i < DOCK.plotCount; i++) {
			const o = plotOrigin(i);
			// The deck spans x -80..80; wrecks rest within 30 studs of x = 0; the bay is at x = 0.
			expect(math.abs(o.x) + size.x / 2 <= 80).toBe(true);
			expect(math.abs(o.x) - size.x / 2 >= 30).toBe(true);
		}
	});
	it("hands out the lowest free plot", () => {
		expect(freePlot(new Set(), 8)).toBe(0);
		expect(freePlot(new Set([0, 1, 3]), 8)).toBe(2);
		expect(freePlot(new Set([0, 1, 2, 3, 4, 5, 6, 7]), 8)).toBe(undefined);
	});
});

describe("debug gate", (it) => {
	const base = {
		flagOn: true,
		universeId: 555,
		allowedUniverseIds: [555],
		isStudio: false,
		creatorIsUser: true,
		creatorId: 42,
		userId: 42,
	};
	it("allows the owner in a listed universe", () => {
		expect(debugAllowed(base)).toBe(true);
	});
	it("refuses with the flag off, an unlisted universe, another player or a group owner", () => {
		expect(debugAllowed({ ...base, flagOn: false })).toBe(false);
		expect(debugAllowed({ ...base, allowedUniverseIds: [] })).toBe(false);
		expect(debugAllowed({ ...base, userId: 43 })).toBe(false);
		expect(debugAllowed({ ...base, creatorIsUser: false })).toBe(false);
	});
	it("never shows debug tools (the Derelict debug overlay included) on an unlisted universe outside Studio", () => {
		// PROD's universe is not in the list: even its owner gets nothing there.
		expect(debugAllowed({ ...base, universeId: 999, allowedUniverseIds: [10782075511], isStudio: false })).toBe(false);
		// A real player on TEST who is not the owner gets nothing either.
		expect(debugAllowed({ ...base, userId: base.userId + 1 })).toBe(false);
	});
	it("refuses the owner in Studio on a published place whose universe is not listed (PROD)", () => {
		// Studio opened on the PROD place: /resetme and /grant there would change real saves.
		expect(debugAllowed({ ...base, isStudio: true, universeId: 999, allowedUniverseIds: [555] })).toBe(false);
		expect(debugAllowed({ ...base, isStudio: true, allowedUniverseIds: [] })).toBe(false);
		expect(debugUniverseAllowed(true, 999, [555])).toBe(false);
	});
	it("allows the owner in Studio on an unpublished place (universe id 0)", () => {
		expect(debugAllowed({ ...base, isStudio: true, universeId: 0, allowedUniverseIds: [555] })).toBe(true);
		expect(debugUniverseAllowed(true, 0, [])).toBe(true);
	});
	it("allows the owner on TEST, in Studio and in a live server", () => {
		const test = { ...base, universeId: 10782075511, allowedUniverseIds: [10782075511] };
		expect(debugAllowed({ ...test, isStudio: true })).toBe(true);
		expect(debugAllowed({ ...test, isStudio: false })).toBe(true);
	});
	it("never treats universe id 0 as allowed outside Studio", () => {
		expect(debugUniverseAllowed(false, 0, [555])).toBe(false);
		expect(debugAllowed({ ...base, isStudio: false, universeId: 0 })).toBe(false);
	});
	it("reads /grant amounts within the limit", () => {
		expect(parseGrant("/grant 500", 1000)).toBe(500);
		expect(parseGrant("  /grant 7 ", 1000)).toBe(7);
		expect(parseGrant("/grant 0", 1000)).toBe(undefined);
		expect(parseGrant("/grant 1001", 1000)).toBe(undefined);
		expect(parseGrant("/grant -5", 1000)).toBe(undefined);
		expect(parseGrant("/grant 1.5", 1000)).toBe(undefined);
		expect(parseGrant("/grant", 1000)).toBe(undefined);
	});
});

describe("lite mode and perf buckets", (it) => {
	it("turns auto Lite on after a full window under the threshold, and keeps it on", () => {
		const d = new LiteDetector(30, 5);
		for (let i = 0; i < 60 * 5; i++) d.sample(1 / 60);
		expect(d.autoLite()).toBe(false);
		for (let i = 0; i < 20 * 6; i++) d.sample(1 / 20);
		expect(d.autoLite()).toBe(true);
		for (let i = 0; i < 60 * 10; i++) d.sample(1 / 60);
		expect(d.autoLite()).toBe(true);
	});
	it("ignores a single long hitch", () => {
		const d = new LiteDetector(30, 5);
		d.sample(10);
		for (let i = 0; i < 60 * 5; i++) d.sample(1 / 60);
		expect(d.autoLite()).toBe(false);
	});
	it("the saved setting wins over auto", () => {
		expect(liteActive("on", false)).toBe(true);
		expect(liteActive("off", true)).toBe(false);
		expect(liteActive("auto", true)).toBe(true);
		expect(nextLiteSetting("auto")).toBe("on");
		expect(nextLiteSetting("on")).toBe("off");
		expect(nextLiteSetting("off")).toBe("auto");
	});
	it("buckets frame rates and devices into small fixed sets", () => {
		expect(fpsBucket(10)).toBe("lt20");
		expect(fpsBucket(25)).toBe("20to30");
		expect(fpsBucket(59.9)).toBe("45to60");
		expect(fpsBucket(144)).toBe("60plus");
		expect(fpsBucket(0 / 0)).toBe("lt20");
		expect(deviceClass(true, false, 400)).toBe("phone");
		expect(deviceClass(true, false, 800)).toBe("tablet");
		expect(deviceClass(false, true, 1080)).toBe("console");
		expect(deviceClass(false, false, 1080)).toBe("desktop");
		expect(isFpsBucket("lt20")).toBe(true);
		expect(isFpsBucket("fast")).toBe(false);
		expect(isDeviceClass("phone")).toBe(true);
		expect(isDeviceClass(1)).toBe(false);
	});
});
