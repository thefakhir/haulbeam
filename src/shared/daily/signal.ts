// The Derelict Signal: after a daily reward, the player's next towed bot reboots with Echo and is
// soulbound (bound = true: never sold to KZ-4, listed, gifted or evicted). Echo is never rolled;
// this is the only way to get it. Pure: no Roblox services.
import { MUTATION_SETTINGS, MutationId } from "shared/content/generatedWeather";
import { Bot } from "shared/profile/schema";

export const ECHO: MutationId = "echo";

/**
 * The bot with the Signal applied: Echo first in its mutations (so the per-bot limit never drops
 * it; the last rolled mutation gives way if the bot was already full), bound, origin "daily".
 */
export function withSignal(bot: Bot): Bot {
	const muts = [ECHO as string];
	for (const m of bot.muts) {
		if (muts.size() >= MUTATION_SETTINGS.maxPerBot) break;
		if (m !== ECHO) muts.push(m);
	}
	return { ...bot, muts, bound: true, origin: "daily" };
}

/** True when a stored bot carries Echo. */
export function hasEcho(bot: { readonly muts?: ReadonlyArray<string> }): boolean {
	return typeIs(bot.muts, "table") && bot.muts.includes(ECHO);
}
