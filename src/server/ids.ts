// Server ids: HttpService GUIDs (bot uids, session nonces). GenerateGUID works with HTTP requests
// disabled.
import { HttpService } from "@rbxts/services";
import { IdSource } from "shared/ids";

export const guidIds: IdSource = {
	next() {
		return HttpService.GenerateGUID(false);
	},
};
