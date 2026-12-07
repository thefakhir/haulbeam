// A frozen schema-1 save, as slice 2 writes it. Never edit it once a build has shipped with
// schema 1: migration specs must keep loading it. Two Common Rust Scuttlers on pads, Scrap from
// income and an offline claim, and a ledger that matches.
//
// Its type is written out here as plain data, on purpose not the live ProfileV1: later slices
// add fields to ProfileV1 without a schema bump (Reconcile fills them in), and the fixture must
// stay exactly what slice 2 saved, without edits and without breaking the build. (Slice 3 added
// `upgrades`; a slice-2 save has none, and Reconcile fills it in at load.)

/** One saved bot, as slice 2 wrote it. */
export interface SliceTwoBot {
	model: string;
	rarity: string;
	size: number;
	muts: Array<string>;
	variant: string;
	bound: boolean;
	state: string;
	origin: string;
}

/** A schema-1 save, as slice 2 wrote it. */
export interface SliceTwoSave {
	schema: number;
	sessionNonce: string;
	saveSeq: number;
	scrap: number;
	ledger: {
		minted: Record<string, number>;
		burned: Record<string, number>;
		xferIn: number;
		xferOut: number;
		escrow: number;
		drift: number;
		botsMinted: number;
		botsBurned: number;
		botsIn: number;
		botsOut: number;
	};
	frozenReason?: string;
	beamPower: number;
	bots: Record<string, SliceTwoBot>;
	docked: Array<string>;
	offlinePending: number;
	settings: { lite: string };
	lastSeen: number;
}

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
