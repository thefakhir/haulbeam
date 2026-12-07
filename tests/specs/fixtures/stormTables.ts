// Bonus Storm fixtures shared by two specs, so the two copies of the storm rule agree: the game's
// src/shared/drive/storm.ts (run by tests/specs/salvageDrive.spec.ts under Lune) and the content
// check's content/drive.ts (run by tests/node/drive.test.ts under Node). Plain data with no
// imports, so both compilers can read it. Only tables that need no scale-back are here: the content
// check refuses those, and the game scales them back (salvageDrive.spec.ts covers that case).

export interface StormFixtureRow {
	readonly id: string;
	readonly weight: number;
}

export interface StormFixture {
	readonly name: string;
	readonly rows: ReadonlyArray<StormFixtureRow>;
	readonly multiplierBp: number;
	/** The weights after the storm, in the same row order. */
	readonly expected: ReadonlyArray<number>;
}

const BASE: ReadonlyArray<StormFixtureRow> = [
	{ id: "none", weight: 9300 },
	{ id: "frosted", weight: 250 },
	{ id: "rusted_gold", weight: 180 },
	{ id: "ionized", weight: 120 },
	{ id: "solar_flared", weight: 90 },
	{ id: "void_touched", weight: 60 },
];

const CRYO: ReadonlyArray<StormFixtureRow> = [
	{ id: "none", weight: 8800 },
	{ id: "frosted", weight: 750 },
	{ id: "rusted_gold", weight: 180 },
	{ id: "ionized", weight: 120 },
	{ id: "solar_flared", weight: 90 },
	{ id: "void_touched", weight: 60 },
];

export const STORM_FIXTURES: ReadonlyArray<StormFixture> = [
	{ name: "base table x2", rows: BASE, multiplierBp: 20000, expected: [8600, 500, 360, 240, 180, 120] },
	{ name: "weather-boosted table x2", rows: CRYO, multiplierBp: 20000, expected: [7600, 1500, 360, 240, 180, 120] },
	{ name: "x1 leaves the table alone", rows: BASE, multiplierBp: 10000, expected: [9300, 250, 180, 120, 90, 60] },
	{
		name: "odd weights round down and none takes the rest",
		rows: [
			{ id: "none", weight: 9997 },
			{ id: "a", weight: 1 },
			{ id: "b", weight: 2 },
		],
		multiplierBp: 15000,
		expected: [9996, 1, 3],
	},
	{
		name: "none row not first",
		rows: [
			{ id: "a", weight: 100 },
			{ id: "none", weight: 9900 },
		],
		multiplierBp: 20000,
		expected: [200, 9800],
	},
];
