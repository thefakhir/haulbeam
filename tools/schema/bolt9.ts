// Zod schema for content/bolt9.json5 (slice 15): BOLT-9's pace and lines, the daily reward,
// streak stamps and their beam trails, the badge id and the anti-cheat defaults. Shapes only;
// rules across fields and files live in content/bolt9.ts. Node only; nothing here ships to Roblox.
import { z } from "zod";

const snakeId = z.string().regex(/^[a-z][a-z0-9_]*$/, "use lower_snake_case: a letter, then letters, digits or _");
const hex = z.string().regex(/^#[0-9A-F]{6}$/, "use #RRGGBB in upper case");
const name = z.string().trim().min(1).max(32);
/** A fixed line BOLT-9 says: short enough for one speech bubble. */
const line = z.string().trim().min(1).max(90);
const lines = z.array(line).min(1).max(8);
const thinkSeconds = z.number().finite().min(0).max(30);
/** Whole Scrap below 2^53. */
const scrapAmount = z.number().int().nonnegative().lt(2 ** 53);

/**
 * The anti-cheat thresholds Config_v1 may override ("antiCheat"), with the range a value must be
 * in. The defaults below must be in range too. tools/codegen-bolt9.ts copies this table into the
 * game, and tools/liveConfig.ts checks edits against it.
 */
export const ANTI_CHEAT_LIVE_RANGES = {
	floorRejectBp: { min: 1000, max: 10000 },
	floorSuspiciousBp: { min: 1000, max: 20000 },
	speedFlagStuds: { min: 16, max: 100 },
	speedRejectStuds: { min: 18, max: 100 },
	heightStuds: { min: 4, max: 50 },
	graceSamples: { min: 1, max: 20 },
} as const;

export type AntiCheatLiveKey = keyof typeof ANTI_CHEAT_LIVE_RANGES;

const live = (k: AntiCheatLiveKey) => z.number().int().min(ANTI_CHEAT_LIVE_RANGES[k].min).max(ANTI_CHEAT_LIVE_RANGES[k].max);

export const bolt9FileSchema = z.strictObject({
	pace: z.strictObject({
		parMultiplierBp: z.number().int().min(10000).max(30000),
		thinkSeconds: z.strictObject({ easy: thinkSeconds, mid: thinkSeconds, hard: thinkSeconds, setpiece: thinkSeconds }),
	}),
	lines: z.strictObject({
		start: lines,
		overtake: lines,
		overtaken: lines,
		win: lines,
		loss: lines,
		/** Stamp day count (as a string key) -> line. */
		streak: z.record(z.string().regex(/^[1-9][0-9]*$/), line),
	}),
	reward: z.strictObject({
		scrapTiers: z.array(z.strictObject({ minBeamPower: z.number().int().nonnegative(), scrap: scrapAmount.positive() })).min(1),
		capScrap: scrapAmount.positive(),
	}),
	streakTiers: z
		.array(z.strictObject({ days: z.number().int().min(2).max(365), trail: snakeId.max(32), displayName: name, mainHex: hex }))
		.min(1),
	badgeId: z.number().int().nonnegative().lt(2 ** 53),
	antiCheat: z.strictObject({
		floorRejectBp: live("floorRejectBp"),
		floorSuspiciousBp: live("floorSuspiciousBp"),
		speedFlagStuds: live("speedFlagStuds"),
		speedRejectStuds: live("speedRejectStuds"),
		speedWindowTenths: z.number().int().min(5).max(100),
		gapStuds: z.number().int().min(4).max(100),
		settleTenths: z.number().int().min(0).max(50),
		heightStuds: live("heightStuds"),
		graceSamples: live("graceSamples"),
		edgeTenths: z.number().int().min(0).max(19),
	}),
	echoHighlights: z.number().int().min(0).max(16),
});

export type Bolt9Content = z.infer<typeof bolt9FileSchema>;
