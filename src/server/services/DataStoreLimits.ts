// Game-server DataStore request rate limits (PLAN 2.2, day-1 item 11). Open Cloud reads by the
// audit share the experience's DataStore budget with live servers, so servers cap their own use
// below the default budget. Checked in TEST by the slice-2 smoke test (2026-12-07): a server
// accepts the call for GetAsync and SetIncrementAsync, and refuses it for UpdateAsync ("Does not
// apply to DataStoreRequestType.UpdateAsync"), so no limit is set for UpdateAsync, the request
// ProfileStore mostly uses. Whether an accepted limit actually throttles requests is not checked.
import { DataStoreService } from "@rbxts/services";

/** Requests per minute: a base, plus this many for each player in the server. */
export const DATASTORE_LIMITS: ReadonlyArray<[Enum.DataStoreRequestType, number, number]> = [
	[Enum.DataStoreRequestType.GetAsync, 30, 5],
	[Enum.DataStoreRequestType.SetIncrementAsync, 30, 5],
];

export interface LimitResult {
	readonly requestType: string;
	readonly ok: boolean;
	readonly error?: string;
}

/** Applies the limits, each in its own pcall; never throws. */
export function applyDataStoreLimits(): Array<LimitResult> {
	const results = new Array<LimitResult>();
	for (const [requestType, base, perPlayer] of DATASTORE_LIMITS) {
		const [ok, err] = pcall(() => DataStoreService.SetRateLimitForRequestType(requestType, base, perPlayer));
		if (!ok) warn(`[Haulbeam] SetRateLimitForRequestType(${requestType.Name}) failed: ${tostring(err)}`);
		results.push({ requestType: requestType.Name, ok, error: ok ? undefined : tostring(err) });
	}
	return results;
}
