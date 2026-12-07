// UTC dates as the Daily Derelict keys them: "yyyymmdd". Pure: no Roblox services.

function pad(n: number, width: number): string {
	return string.format(`%0${width}d`, n);
}

/** Civil date from days since 1970-01-01 (Howard Hinnant's algorithm), all integer maths. */
export function civilFromDays(days: number): { year: number; month: number; day: number } {
	const z = days + 719468;
	const era = math.floor(z / 146097);
	const doe = z - era * 146097;
	const yoe = math.floor((doe - math.floor(doe / 1460) + math.floor(doe / 36524) - math.floor(doe / 146096)) / 365);
	const doy = doe - (365 * yoe + math.floor(yoe / 4) - math.floor(yoe / 100));
	const mp = math.floor((5 * doy + 2) / 153);
	const day = doy - math.floor((153 * mp + 2) / 5) + 1;
	const month = mp < 10 ? mp + 3 : mp - 9;
	const year = yoe + era * 400 + (month <= 2 ? 1 : 0);
	return { year, month, day };
}

/** The UTC date key of a Unix time in seconds. Rollover is at 00:00 UTC. */
export function utcDateKey(unixSeconds: number): string {
	const d = civilFromDays(math.floor(unixSeconds / 86400));
	return pad(d.year, 4) + pad(d.month, 2) + pad(d.day, 2);
}
