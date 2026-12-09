// A joining player's launch data (Player:GetJoinData().LaunchData), decoded from JSON. Used by
// the photo stage ({photo: 1}) and the Daily Derelict share links ({d, t}). Launch data is
// written by whoever made the link, so callers check every field.
import { HttpService } from "@rbxts/services";
import { MAX_LAUNCH_DATA } from "shared/daily/share";

/** The decoded launch data, or undefined when there is none, it is too long or it is not JSON. */
export function launchDataOf(player: Player): unknown {
	const [ok, data] = pcall(() => player.GetJoinData().LaunchData);
	if (!ok || !typeIs(data, "string") || data.size() === 0 || data.size() > MAX_LAUNCH_DATA) return undefined;
	const [decoded, value] = pcall(() => HttpService.JSONDecode(data));
	return decoded ? value : undefined;
}
