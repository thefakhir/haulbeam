// Thin wrapper over AnalyticsService (plan 2.9). Every call is pcall-wrapped: analytics must
// never break gameplay. Event names and field values are small fixed sets, to stay inside the
// custom event and field-combination limits.
import { AnalyticsService } from "@rbxts/services";
import { TowRejectReason } from "shared/towserver/validation";

/** Onboarding funnel steps that exist so far, with their fixed step numbers. */
const FUNNEL_STEPS = {
	spawn: 1,
	first_lock: 2,
	first_dock: 3,
} as const;
export type FunnelStep = keyof typeof FUNNEL_STEPS;

const FIELD_1 = Enum.AnalyticsCustomFieldKeys.CustomField01.Name;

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

export function logTowReject(player: Player, reason: TowRejectReason): void {
	safely("tow_reject", () => AnalyticsService.LogCustomEvent(player, "tow_reject", 1, { [FIELD_1]: reason }));
}

export function logRemoteReject(player: Player, remoteName: string): void {
	safely("remote_reject", () =>
		AnalyticsService.LogCustomEvent(player, "remote_reject", 1, { [FIELD_1]: remoteName }),
	);
}

export function forgetPlayer(player: Player): void {
	logged.delete(player.UserId);
}
