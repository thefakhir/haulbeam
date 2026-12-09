// Thin wrapper over AnalyticsService. Every call is pcall-wrapped: analytics must
// never break gameplay. Event names and field values are small fixed sets, to stay inside the
// custom event and field-combination limits.
import { AnalyticsService } from "@rbxts/services";
import { RelayRejectReason } from "shared/zones/relay";

/** Onboarding funnel steps that exist so far, with their fixed step numbers. */
const FUNNEL_STEPS = {
	spawn: 1,
	first_lock: 2,
	first_dock: 3,
	reveal_seen: 4,
	capacitor_used: 5,
	rare_docked: 6,
	first_upgrade: 7,
	registry_open: 8,
	daily_unsealed: 9,
	first_daily_finish: 10,
} as const;
export type FunnelStep = keyof typeof FUNNEL_STEPS;

const FIELD_1 = Enum.AnalyticsCustomFieldKeys.CustomField01.Name;
const FIELD_2 = Enum.AnalyticsCustomFieldKeys.CustomField02.Name;

/** userId -> funnel steps already logged this session. */
const logged = new Map<number, Set<FunnelStep>>();

function safely(what: string, fn: () => void): void {
	const [ok, err] = pcall(fn);
	if (!ok) {
		warn(`[Haulbeam] analytics ${what} failed: ${tostring(err)}`);
	}
}

/** Logs a funnel step once per player per session. */
export function logFunnel(player: Player, step: FunnelStep): void {
	let steps = logged.get(player.UserId);
	if (!steps) {
		steps = new Set();
		logged.set(player.UserId, steps);
	}
	if (steps.has(step)) return;
	steps.add(step);
	safely(step, () => AnalyticsService.LogOnboardingFunnelStepEvent(player, FUNNEL_STEPS[step], step));
}

/** The first-time guide reached a step (shared/tutorial/steps): grab, bring or done. */
export function logTutorialStep(player: Player, step: string): void {
	safely("tutorial_step", () => AnalyticsService.LogCustomEvent(player, "tutorial_step", 1, { [FIELD_1]: step }));
}

/** A refused tow or dock claim; relay claims add their own reasons (no_relay, relay_not_owned, zone_locked). */
export function logTowReject(player: Player, reason: RelayRejectReason): void {
	safely("tow_reject", () => AnalyticsService.LogCustomEvent(player, "tow_reject", 1, { [FIELD_1]: reason }));
}

export function logRemoteReject(player: Player, remoteName: string): void {
	safely("remote_reject", () =>
		AnalyticsService.LogCustomEvent(player, "remote_reject", 1, { [FIELD_1]: remoteName }),
	);
}

/** A failed ledger audit: kind is "small" (recorded in drift) or "freeze". */
export function logLedgerViolation(player: Player, kind: "small" | "freeze"): void {
	safely("ledger_violation", () =>
		AnalyticsService.LogCustomEvent(player, "ledger_violation", 1, { [FIELD_1]: kind }),
	);
}

/** The client's frame-rate bucket and device class (from the guarded PerfReport remote). */
export function logPerfBucket(player: Player, fpsBucket: string, device: string): void {
	safely("perf_bucket", () =>
		AnalyticsService.LogCustomEvent(player, "perf_bucket", 1, { [FIELD_1]: fpsBucket, [FIELD_2]: device }),
	);
}

/** A zone gate opened (slice 5): progression path zone_unlock, level = the zone's place in unlock order. */
export function logZoneUnlock(player: Player, zone: string, level: number): void {
	safely("zone_unlock", () => AnalyticsService.LogProgressionCompleteEvent(player, "zone_unlock", level, zone));
}

/** Scrap spent into a named ledger sink (zone_fee, relay): an economy sink event. */
export function logEconomySink(player: Player, sink: string, amount: number, endingBalance: number, item: string): void {
	safely(sink, () =>
		AnalyticsService.LogEconomyEvent(
			player,
			Enum.AnalyticsEconomyFlowType.Sink,
			"Scrap",
			amount,
			endingBalance,
			Enum.AnalyticsEconomyTransactionType.Shop.Name,
			`${sink}:${item}`,
		),
	);
}

/** The beam overloaded and dropped a wreck: zone id and mass band id. */
export function logTowOverload(player: Player, zone: string, massBand: string): void {
	safely("tow_overload", () =>
		AnalyticsService.LogCustomEvent(player, "tow_overload", 1, { [FIELD_1]: zone, [FIELD_2]: massBand }),
	);
}

/**
 * An art asset is on its fallback (plan 1b analytics: asset_fallback{assetId, reason}). Logged
 * once per model per server at boot. LogCustomEvent needs a player, so the event is stored and
 * sent with the first player who joins.
 */
const pendingFallbacks = new Array<{ assetId: number; reason: string }>();

export function logAssetFallback(assetId: number, reason: string): void {
	pendingFallbacks.push({ assetId, reason });
}

/** Sends the stored asset_fallback events with this player (the first to join). */
export function flushAssetFallbacks(player: Player): void {
	while (pendingFallbacks.size() > 0) {
		const e = pendingFallbacks.remove(0)!;
		safely("asset_fallback", () =>
			AnalyticsService.LogCustomEvent(player, "asset_fallback", 1, {
				[FIELD_1]: tostring(e.assetId),
				[FIELD_2]: e.reason,
			}),
		);
	}
}

export function forgetPlayer(player: Player): void {
	logged.delete(player.UserId);
}

/** A weather window a player was in the server for (slice 6): once per player per window. */
export function logWeatherPresent(player: Player, weatherId: string): void {
	safely("weather_present", () =>
		AnalyticsService.LogCustomEvent(player, "weather_present", 1, { [FIELD_1]: weatherId }),
	);
}

/** Scrap minted from a named ledger source (exchange_fill, salvage, drive): an economy source event. */
export function logEconomySource(player: Player, source: string, amount: number, endingBalance: number, item: string): void {
	if (amount <= 0) return;
	safely(source, () =>
		AnalyticsService.LogEconomyEvent(
			player,
			Enum.AnalyticsEconomyFlowType.Source,
			"Scrap",
			amount,
			endingBalance,
			Enum.AnalyticsEconomyTransactionType.Gameplay.Name,
			`${source}:${item}`,
		),
	);
}

/** The player tapped the rare-catch feed (slice 13). No fields. */
export function logFeedClick(player: Player): void {
	safely("feed_click", () => AnalyticsService.LogCustomEvent(player, "feed_click", 1));
}

/** A Daily Derelict room reset: a laser hit, a fall or a manual reset (slice 14). */
export function logChunkFail(player: Player, chunkId: string): void {
	safely("chunk_fail", () => AnalyticsService.LogCustomEvent(player, "chunk_fail", 1, { [FIELD_1]: chunkId }));
}

/** A runner left the Daily Derelict mid-room (slice 14). */
export function logChunkQuit(player: Player, chunkId: string): void {
	safely("chunk_quit", () => AnalyticsService.LogCustomEvent(player, "chunk_quit", 1, { [FIELD_1]: chunkId }));
}

/**
 * Progression path daily_stage: stage k (1-4) started, completed or failed (left mid-stage). The
 * level name is "stage_k": the engine warns "levelName is invalid" on an event without one.
 */
export function logDailyStage(player: Player, what: "start" | "complete" | "fail", stage: number): void {
	const levelName = `stage_${stage}`;
	safely("daily_stage", () => {
		if (what === "start") AnalyticsService.LogProgressionStartEvent(player, "daily_stage", stage, levelName);
		else if (what === "complete") AnalyticsService.LogProgressionCompleteEvent(player, "daily_stage", stage, levelName);
		else AnalyticsService.LogProgressionFailEvent(player, "daily_stage", stage, levelName);
	});
}

/**
 * A Daily Derelict anti-cheat refusal (slice 15): "too_fast" (a room under its floor), "wall" or
 * "high" (samples off the runner's cells or above the floor), "speed_flag" (flagged only).
 */
export function logDailyReject(player: Player, reason: string): void {
	safely("daily_reject", () => AnalyticsService.LogCustomEvent(player, "daily_reject", 1, { [FIELD_1]: reason }));
}

/** A room cleared just above its refusal floor but below the suspicious share (slice 15). */
export function logTimeSuspicious(player: Player): void {
	safely("time_suspicious", () => AnalyticsService.LogCustomEvent(player, "time_suspicious", 1));
}

/** A finished run against BOLT-9 (slice 15): who won, and the gap in a coarse bucket. */
export function logBoltResult(player: Player, win: boolean, deltaBucket: string): void {
	safely("bolt_result", () =>
		AnalyticsService.LogCustomEvent(player, "bolt_result", 1, { [FIELD_1]: win ? "win" : "loss", [FIELD_2]: deltaBucket }),
	);
}

/** A player joined through a Daily Derelict share link (slice 16b): source "time", "today" or "stale". */
export function logShareJoin(player: Player, source: "time" | "today" | "stale"): void {
	safely("share_join", () => AnalyticsService.LogCustomEvent(player, "share_join", 1, { [FIELD_1]: source }));
}
