// Names the server and client share for the KZ-4 Exchange: remotes, events, player attributes,
// the stall in Workspace, and the bot uid shape the Sell remote accepts.
// Pure: no Roblox services.
import { Vec3, vec } from "shared/tow/vec";

/** Client to server remotes (specs in shared/net/remotes.ts). */
export const EXCHANGE_REMOTES = {
	/** ("order", botUid, orderIndex) or ("salvage", botUid). */
	sell: "Sell",
	/** (): asks for an ExchangeState event. */
	view: "ExchangeView",
} as const;

/** Server to client: (view: ExchangeView), the board as this player sees it. */
export const EXCHANGE_STATE_EVENT = "ExchangeState";
/**
 * Server to client: (kind: "order" | "salvage", ok: boolean, reason: string, scrap: number,
 * model: string). reason is "" when ok.
 */
export const EXCHANGE_RESULT_EVENT = "ExchangeResult";

/** Player attributes the server keeps up to date. */
export const EXCHANGE_ATTR = {
	/** The exchange.enabled flag as the server reads it now. */
	enabled: "ExchangeEnabled",
	/** Whole seconds of play left before KZ-4 trades; 0 once open. */
	unlockIn: "ExchangeUnlockIn",
} as const;

/** The stall Model in Workspace (built by the server) and its parts the client uses. */
export const EXCHANGE_STALL = "KZ4Exchange";
/** An invisible anchor part on the stall that holds the ProximityPrompt; it never changes. */
export const EXCHANGE_PROMPT_ANCHOR = "PromptAnchor";
/** The KZ-4 robot Model inside the stall. */
export const KZ4_MODEL = "KZ4";
/** Parts of KZ-4 tagged with this attribute make up the ticker visor the client animates. */
export const TICKER_ATTR = "Ticker";

/**
 * Where the stall stands on the Dock Ring deck: across the spawn from the Capacitor Rig, clear of
 * the plots, the dock bay and the wreck lanes. Its counter faces EXCHANGE_STALL_FACES (the spawn).
 * Hand-placed; tuned by eye in the play test.
 */
export const EXCHANGE_STALL_POSITION: Vec3 = vec(-18, 0, -16);
export const EXCHANGE_STALL_FACES: Vec3 = vec(0, 0, -10);

/** Horizontal distance from a character to the stall, for the trade range check. */
export function distanceToStall(position: Vec3): number {
	const dx = position.x - EXCHANGE_STALL_POSITION.x;
	const dz = position.z - EXCHANGE_STALL_POSITION.z;
	return math.sqrt(dx * dx + dz * dz);
}

/** HttpService GUIDs are 36 characters; specs use short ids. */
export const BOT_UID_MAX_LENGTH = 36;

/** A bot uid as the server issues them: letters, digits and hyphens, at most 36 characters. */
export function isBotUid(value: unknown): value is string {
	return (
		typeIs(value, "string") &&
		value.size() >= 1 &&
		value.size() <= BOT_UID_MAX_LENGTH &&
		string.match(value, "^[%w%-]+$")[0] !== undefined
	);
}

export type SellRequest =
	| { readonly kind: "order"; readonly uid: string; readonly orderIndex: number }
	| { readonly kind: "salvage"; readonly uid: string };

/** Largest order index the remote accepts (the content allows at most 8 orders). */
export const MAX_ORDER_INDEX = 7;

/** Parses the Sell payload; undefined when malformed. */
export function parseSell(args: ReadonlyArray<unknown>): [SellRequest] | undefined {
	const kind = args[0];
	const uid = args[1];
	if (!isBotUid(uid)) return undefined;
	if (kind === "salvage" && args.size() === 2) return [{ kind: "salvage", uid }];
	if (kind === "order" && args.size() === 3) {
		const index = args[2];
		if (!typeIs(index, "number") || index !== index || index % 1 !== 0 || index < 0 || index > MAX_ORDER_INDEX) {
			return undefined;
		}
		return [{ kind: "order", uid, orderIndex: index }];
	}
	return undefined;
}
