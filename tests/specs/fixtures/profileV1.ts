// A frozen schema-1 save, as slice 2 writes it. Never edit it once a build has shipped with
// schema 1: migration specs must keep loading it. Two Common Rust Scuttlers on pads, Scrap from
// income and an offline claim, and a ledger that matches.
// Slice 3 added `upgrades` to the template; a slice-2 save has none, and Reconcile fills it in at
// load (profile.spec.ts checks that), so the fixture's type leaves it out.
import { ProfileV1 } from "shared/profile/schema";

/** A schema-1 save as slice 2 wrote it: everything but the fields later slices added. */
export type SliceTwoSave = Omit<ProfileV1, "upgrades">;

export const PROFILE_V1_FIXTURE: SliceTwoSave = {
	schema: 1,
	sessionNonce: "fixture-nonce",
	saveSeq: 0,
	scrap: 150,
	ledger: {
		minted: { tow_income: 120, offline: 30 },
		burned: {},
		xferIn: 0,
		xferOut: 0,
		escrow: 0,
		drift: 0,
		botsMinted: 2,
		botsBurned: 0,
		botsIn: 0,
		botsOut: 0,
	},
	beamPower: 2,
	bots: {
		"bot-a": {
			model: "scuttler_rustback",
			rarity: "C",
			size: 10000,
			muts: [],
			variant: "standard",
			bound: false,
			state: "owned",
			origin: "tow",
		},
		"bot-b": {
			model: "scuttler_rustback",
			rarity: "C",
			size: 10000,
			muts: [],
			variant: "standard",
			bound: false,
			state: "owned",
			origin: "tow",
		},
	},
	docked: ["bot-a", "bot-b"],
	offlinePending: 0,
	settings: { lite: "auto" },
	lastSeen: 1_799_990_000,
};
