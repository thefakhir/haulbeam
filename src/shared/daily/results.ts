// The results card's lines after a Daily Derelict run: the time against BOLT-9's, the best time
// of the day, and what the first finish of the day paid (or why nothing was paid). Pure: no
// Roblox services, so a spec checks the wording.
import { BOLT9 } from "shared/content/generatedBolt9";
import { RunResult } from "./contract";
import { formatRunTime } from "./format";

const UNPAID_TEXT: Record<string, string> = {
	rewarded: "Today's reward is already yours. Best time still counts.",
	too_old: "That course is too old to pay a reward.",
	future: "That course is not today's yet.",
	frozen: "Rewards are paused on this account.",
	busy: "The reward could not be paid right now. Finish again to claim it.",
	error: "The reward could not be paid right now. Finish again to claim it.",
	no_profile: "The reward could not be paid right now. Finish again to claim it.",
	mint_failed: "The reward could not be paid right now.",
	bad_date: "That course has no date, so it pays no reward.",
};

function stampName(days: number): string {
	for (const t of BOLT9.streakTiers) if (t.days === days) return t.displayName;
	return `${days}-day trail`;
}

export function resultLines(r: RunResult): Array<string> {
	const out = new Array<string>();
	const gap = math.abs(r.timeMs - r.boltMs);
	out.push(
		`Your time ${formatRunTime(r.timeMs)}   BOLT-9 ${formatRunTime(r.boltMs)}   (${r.beatBolt ? "-" : "+"}${formatRunTime(gap)})`,
	);
	out.push(`Best today ${formatRunTime(r.bestMs)}${r.newBest ? "  NEW BEST" : ""}   Par ${formatRunTime(r.parMs)}`);
	if (r.practice) out.push("Practice Day: no leaderboard today, and your streak is safe.");
	if (r.reward !== undefined) {
		out.push(`Daily reward: +${r.reward.scrap} Scrap`);
		if (r.reward.signal) out.push("Derelict Signal: your next tow reboots with Echo (soulbound).");
		else out.push("Derelict Signal: one is already waiting for your next tow (Signals do not stack).");
		out.push(`Streak: ${r.reward.streak} day${r.reward.streak === 1 ? "" : "s"}`);
		for (const d of r.reward.newStamps) out.push(`Streak stamp! ${stampName(d)} unlocked.`);
	} else if (r.unpaid !== undefined) {
		out.push(UNPAID_TEXT[r.unpaid] ?? "No reward this time.");
	}
	return out;
}

/** The results card's headline: the time in large type, and BOLT-9's time with the gap under it. */
export interface ResultHeadline {
	readonly time: string;
	readonly versus: string;
	readonly ahead: boolean;
}

export function resultHeadline(r: RunResult): ResultHeadline {
	const gap = math.abs(r.timeMs - r.boltMs);
	return {
		time: formatRunTime(r.timeMs),
		versus: `BOLT-9 ${formatRunTime(r.boltMs)}  (${r.beatBolt ? "-" : "+"}${formatRunTime(gap)})`,
		ahead: r.beatBolt,
	};
}

/** The lines under the headline: resultLines without its first line, which the headline shows. */
export function resultDetailLines(r: RunResult): Array<string> {
	return resultLines(r).filter((_, i) => i > 0);
}
