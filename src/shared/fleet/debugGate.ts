// Who may use the debug chat commands, and how /grant reads its amount. Pure: no Roblox services.
// Debug commands run only when their flag is on, in a universe listed in content/flags.json5
// (the TEST experience) or in Studio on a place that was never published (universe id 0), and
// only for the experience's owner (a user, not a group). Studio opened on the PROD place has the
// PROD universe id, so it gets nothing: /resetme and /grant there would change real saves.

export interface DebugContext {
	readonly flagOn: boolean;
	readonly universeId: number;
	readonly allowedUniverseIds: ReadonlyArray<number>;
	readonly isStudio: boolean;
	readonly creatorIsUser: boolean;
	readonly creatorId: number;
	readonly userId: number;
}

/**
 * Whether debug tools may exist in this universe at all: a listed (TEST) universe, or Studio on an
 * unpublished place (universe id 0). Never any other universe, in Studio or not.
 */
export function debugUniverseAllowed(isStudio: boolean, universeId: number, allowed: ReadonlyArray<number>): boolean {
	if (allowed.includes(universeId)) return true;
	return isStudio && universeId === 0;
}

export function debugAllowed(ctx: DebugContext): boolean {
	if (!ctx.flagOn) return false;
	if (!debugUniverseAllowed(ctx.isStudio, ctx.universeId, ctx.allowedUniverseIds)) return false;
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
