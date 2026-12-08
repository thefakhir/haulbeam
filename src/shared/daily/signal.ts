// The Derelict Signal: after a daily reward, the player's next towed bot reboots with Echo and is
// soulbound (bound = true: never sold to KZ-4, listed or gifted; evicting it from its pad, which
// destroys it for nothing, is allowed after a second confirm so Echo bots never fill the pads for
// good). Echo is never rolled; this is the only way to get it. Pure: no Roblox services.
import { MUTATION_SETTINGS, MutationId } from "shared/content/generatedWeather";
import { FleetCaps, RebootResult, rebootBot } from "shared/fleet/fleet";
import { IdSource } from "shared/ids";
import { Bot, ProfileV1 } from "shared/profile/schema";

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

/** What a docked wreck rebooted into, and whether the Signal was spent on it. */
export interface SignalReboot {
	readonly result: RebootResult;
	/** The bot as rebooted: with Echo and bound when the Signal was spent. */
	readonly bot: Bot;
	readonly signal: boolean;
}

/**
 * Reboots a docked wreck (shared/fleet/fleet rebootBot), spending a waiting Signal on it. A
 * scripted catch (the first-session guide's) keeps its scripted rolls and leaves the Signal
 * waiting. The Signal is spent only when the bot really reboots: a full storage keeps it for the
 * next tow.
 */
export function rebootWithSignal(
	data: ProfileV1,
	rolled: Bot,
	scripted: boolean,
	ids: IdSource,
	caps: FleetCaps,
	beamPowerGain?: number,
): SignalReboot {
	const signal = !scripted && data.daily.signalPending === true;
	const bot = signal ? withSignal(rolled) : rolled;
	const result = rebootBot(data, bot, ids, caps, beamPowerGain);
	if (result.ok && signal) data.daily.signalPending = false;
	return { result, bot, signal: result.ok && signal };
}
