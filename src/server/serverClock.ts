// The server's clock: shared server time, the same timeline clients see through
// Workspace:GetServerTimeNow(), so drift paths agree on both sides.
import { Workspace } from "@rbxts/services";
import { Clock } from "shared/clock";

export const serverClock: Clock = {
	now() {
		return Workspace.GetServerTimeNow();
	},
};
