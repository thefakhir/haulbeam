// Who may use the debug chat commands, and how /grant reads its amount. Pure: no Roblox services.
// Debug commands run only when their flag is on, in a universe listed in content/flags.json5
// (the TEST experience) or in Studio, and only for the experience's owner (a user, not a group).

export interface DebugContext {
	readonly flagOn: boolean;
	readonly universeId: number;
	readonly allowedUniverseIds: ReadonlyArray<number>;
	readonly isStudio: boolean;
	readonly creatorIsUser: boolean;
	readonly creatorId: number;
	readonly userId: number;
}

export function debugAllowed(ctx: DebugContext): boolean {
	if (!ctx.flagOn) return false;
	if (!ctx.isStudio && !ctx.allowedUniverseIds.includes(ctx.universeId)) return false;
	return ctx.creatorIsUser && ctx.creatorId > 0 && ctx.userId === ctx.creatorId;
}

/** The amount of "/grant N": a whole number from 1 to max, or undefined. */
export function parseGrant(text: string, max: number): number | undefined {
	const [digits] = string.match(text, "^%s*/grant%s+(%d+)%s*$");
	if (digits === undefined) return undefined;
	const amount = tonumber(digits);
	if (amount === undefined || amount < 1 || amount > max || amount % 1 !== 0) return undefined;
	return amount;
}
