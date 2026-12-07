// Zod schema for content/onboarding.json5 (slice 8): the first session's scripted beats, the
// airlock tow count and the Decommission threshold banner. Shapes only; rules that compare it
// with the other content files live in content/onboarding.ts. Node only.
import { z } from "zod";

const positive = z.number().finite().positive();
const nonNegative = z.number().finite().nonnegative();
const wholePositive = z.number().int().positive();
const snakeId = z.string().regex(/^[a-z][a-z0-9_]*$/, "use lower_snake_case: a letter, then letters, digits or _");
const displayName = z.string().min(1).max(32);

/** A scripted catch: the bot a scripted wreck reboots into (ids from the collection files). */
const scriptedBot = {
	model: snakeId,
	size: snakeId,
	variant: snakeId,
};

export const onboardingSchema = z.strictObject({
	spawnFromBayStuds: positive,
	firstWreck: z.strictObject({
		wreckType: snakeId,
		aheadStuds: positive,
		heightStuds: nonNegative,
		lifetimeSeconds: positive,
	}),
	firstCatch: z.strictObject({
		...scriptedBot,
		mutations: z.array(z.strictObject({ id: snakeId, displayName })).max(3),
	}),
	revealSeconds: positive,
	rare: z.strictObject({
		wreckType: snakeId,
		...scriptedBot,
		minBeamPower: wholePositive,
		overloadAfterSeconds: positive,
		sideStuds: positive,
		aheadStuds: positive,
		heightStuds: nonNegative,
		travelSeconds: positive,
		lifetimeSeconds: positive,
	}),
	firstUpgrade: z.strictObject({ upgrade: snakeId, minCost: wholePositive }),
	airlockTows: wholePositive,
	decommission: z.strictObject({
		thresholdBase: z.number().int().positive().lt(2 ** 53),
		/** Growth per Decommission in basis points (22000 = x2.2). */
		growthBp: z.number().int().gte(10000),
		maxCount: z.number().int().min(0).max(100),
	}),
});

export type OnboardingContent = z.infer<typeof onboardingSchema>;
