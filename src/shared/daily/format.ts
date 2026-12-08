// Run-time text. Pure: no Roblox services.

/** "m:ss.t" for a time in milliseconds (tenths, rounded down). */
export function formatRunTime(ms: number): string {
	const clamped = math.max(0, math.floor(ms));
	const tenths = math.floor(clamped / 100) % 10;
	const seconds = math.floor(clamped / 1000) % 60;
	const minutes = math.floor(clamped / 60000);
	return string.format("%d:%02d.%d", minutes, seconds, tenths);
}
