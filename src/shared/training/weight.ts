// Weight rules (PLAN 1.3): a wreck's mass band, the Beam Power a tow earns, and how fast the
// beam pulls a wreck for a given Beam Power. Pure: no Roblox services, so Lune specs and the
// smoke test can use it. Numbers come from content/training.json5 and tow.json5.
import { MassBand, SpeedPoint, TowConstants, TrainingConstants } from "shared/content/generated";

export const BP = 10000;

/** The band a mass falls in: the first whose maxMass is at least the mass, else the heaviest. */
export function massBandOf(mass: number, training: TrainingConstants): MassBand {
	for (const band of training.massBands) {
		if (mass <= band.maxMass) return band;
	}
	return training.massBands[training.massBands.size() - 1];
}

/** Beam Power a docked tow of this mass adds. */
export function beamPowerGain(mass: number, training: TrainingConstants): number {
	return massBandOf(mass, training).beamPowerGain;
}

/** The pull: (basePower + Beam Power) / mass. A bad mass or power gives the weakest pull, 0. */
export function pullOf(beamPower: number, mass: number, training: TrainingConstants): number {
	const power = beamPower === beamPower ? math.max(0, beamPower) : 0;
	if (!(mass > 0) || mass === math.huge) return 0;
	return (training.basePower + power) / mass;
}

/** The speed factor in basis points at a pull: straight lines between points, flat past the ends. */
export function speedFactorBp(pull: number, curve: ReadonlyArray<SpeedPoint>): number {
	const first = curve[0];
	if (!(pull > first.pull)) return first.factorBp;
	for (let i = 1; i < curve.size(); i++) {
		const a = curve[i - 1];
		const b = curve[i];
		if (pull <= b.pull) {
			const t = (pull - a.pull) / (b.pull - a.pull);
			return math.floor(a.factorBp + (b.factorBp - a.factorBp) * t);
		}
	}
	return curve[curve.size() - 1].factorBp;
}

/**
 * Tow speed in studs per second: the base tow speed x the curve factor at this pull x the Tow
 * Speed upgrade (speedBonusBp, 1000 = +10%).
 */
export function towSpeedFor(
	mass: number,
	beamPower: number,
	speedBonusBp: number,
	tow: TowConstants,
	training: TrainingConstants,
): number {
	const factor = speedFactorBp(pullOf(beamPower, mass, training), training.speedCurve);
	const bonus = speedBonusBp === speedBonusBp ? math.max(0, speedBonusBp) : 0;
	return (tow.towSpeedStudsPerSecond * factor * (BP + bonus)) / (BP * BP);
}

/**
 * AlignPosition force limit for a tow: enough to hold the mass up against gravity and give it
 * an acceleration of twice its tow speed per second; never more. Mass and power set it through
 * the tow speed.
 */
export function towMaxForce(mass: number, speed: number, gravity: number): number {
	return mass * (gravity + 2 * speed);
}
