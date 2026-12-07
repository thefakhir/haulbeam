// Zod schema for content/drive.json5 (slice 12): the Salvage Drive meter, the Bonus Storm and the
// contributor reward. Shapes only; rules that compare fields or files live in content/drive.ts.
// Node only; nothing here ships to Roblox.
import { z } from "zod";

const finite = z.number().finite();
const positiveInt = z.number().int().positive();
/** Whole Scrap below 2^53, so every stored amount stays exact. */
const scrapAmount = z.number().int().nonnegative().lt(2 ** 53);

export const driveFileSchema = z.strictObject({
	soloTargetTows: positiveInt,
	extraPlayerTargetBp: z.number().int().nonnegative().max(10000),
	pointsPerTow: positiveInt,
	assumedTowsPerMinute: finite.positive(),
	storm: z.strictObject({
		durationSeconds: positiveInt,
		mutationOddsBp: z.number().int().min(10000),
	}),
	rewardDockSeconds: z.number().int().nonnegative(),
	rewardMinScrap: scrapAmount,
	maxBeaconNames: positiveInt.max(50),
	beaconPosition: z.strictObject({ x: finite, y: finite, z: finite }),
});

export type DriveContent = z.infer<typeof driveFileSchema>;
